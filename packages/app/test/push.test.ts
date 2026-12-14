/**
 * The push handler (#56), driven through the signed webhook server against a GitHub that
 * remembers. Hooks are real processes. No network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appJwtAuth,
  createGitHubClient,
  parseEventComment,
  parseManifest,
  readSection,
} from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, META_SHA } from '../../core/test/helpers/fake-github.js';
import { openedRelease } from '../../core/test/helpers/releases.js';
import { pushHandler } from '../src/handlers/push.js';
import { HandlerRegistry, installationClients } from '../src/registry.js';
import { createRuntime } from '../src/runtime.js';
import { captureLogger, SECRET, startServer, stopServer } from './helpers.js';
import { tarball } from './tar-fixture.js';

const BOT = 'mishka[bot]';
const INSTALLATION = 7001;
const FIX = '1'.repeat(40);

const OPENING = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
repos:
  - { name: api, repo: acme/demo-api, source: develop, target: main }
deploy_order: [api]
`;

const CENTRAL = `${OPENING}prechecks:
  - { id: feature-flags, type: command, run: sh ./flags.sh, label: Feature flags, repos: [api] }
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const servers: Server[] = [];
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(stopServer));
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  vi.unstubAllEnvs();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * Release 1.4.0 open, and `mishka-app` serving its installation with the process's own
 * environment. The snapshot's script records where and with what it ran in `record`.
 */
async function setup({ central = CENTRAL as string | null, hooks = 'on' } = {}) {
  const scratch = await mkdtemp(join(tmpdir(), 'mishka-push-'));
  folders.push(scratch);
  const record = join(scratch, 'record');
  // As a deployment would have them.
  vi.stubEnv('MISHKA_PRIVATE_KEY', privateKey);
  vi.stubEnv('MISHKA_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('MISHKA_HOOK_ENV_RECORD', record);
  vi.stubEnv('MISHKA_APP_HOOKS', hooks);

  const opened = await openedRelease(OPENING);
  const { github } = opened;
  // From here on, what is written is written by the App.
  github.writer.login = BOT;

  const meta = { central };
  const snapshot = tarball({
    'flags.sh': [
      '{ pwd; env; } >> "$RECORD"',
      `echo '{"status":"pass","summary":"'"$(cat flags.txt)"'"}'`,
    ].join('\n'),
    'flags.txt': 'all flags off, says the snapshot',
  });

  /** Every request the App sends, as `METHOD /path`, with any `ref` it asked for. */
  const sent: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    const ref = url.searchParams.get('ref');
    sent.push(`${method} ${path}${ref ? `?ref=${ref}` : ''}`);
    let response: Response | undefined;
    if (path === `/app/installations/${INSTALLATION}/access_tokens`) {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (path === '/installation/repositories') {
      const names = [META, 'acme/demo-api'];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path === `/repos/${META}/contents/mishka.yml`) {
      const content = Buffer.from(meta.central ?? '').toString('base64');
      response = meta.central
        ? json(200, { type: 'file', encoding: 'base64', content })
        : json(404, { message: 'Not Found' });
    } else if (path === `/repos/${META}/tarball/${META_SHA}`) {
      response = new Response(new Uint8Array(snapshot), {
        headers: { 'content-type': 'application/x-gzip' },
      });
    }
    if (!response) return github.fetch(input, init);
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  const { logger, lines } = captureLogger();
  const credentials = { appId: '1', privateKey };
  const options = { fetch, throttle: false, logger };
  const clientFor = installationClients(credentials, options);
  const jwtClient = await createGitHubClient({ ...options, auth: appJwtAuth(credentials) });
  const runtime = createRuntime({ clientFor, jwtClient, logger });
  const handlers = new HandlerRegistry().on('push', '*', pushHandler(runtime));
  const started = await startServer(undefined, { handlers, clientFor, logger });
  servers.push(started.server);

  const DONE = /refreshed; manifest rev|concerns no release|nothing was refreshed|failed:/;
  let deliveries = 0;
  /** Delivers a signed `push` and waits until the App is done with it. */
  async function push(repo: string, ref: string, more: Record<string, unknown> = {}) {
    const done = () => lines.filter((line) => DONE.test(line));
    const before = done().length;
    const { status } = await started.deliver({
      event: 'push',
      id: `delivery-${(deliveries += 1)}`,
      payload: {
        ref,
        installation: { id: INSTALLATION },
        repository: { full_name: repo, default_branch: repo === META ? 'main' : 'develop' },
        commits: [],
        ...more,
      },
    });
    expect(status).toBe(202);
    await vi.waitFor(() => expect(done()).toHaveLength(before + 1), { timeout: 5000 });
    expect(lines.filter((line) => line.startsWith('error:'))).toEqual([]);
  }

  /** A fix lands on demo-api's develop. */
  const fix = () => (github.heads['demo-api'] = FIX);
  /** Requests that change something; asking for an installation token changes nothing. */
  const changes = () =>
    sent.filter((line) => !line.startsWith('GET ') && !line.endsWith('/access_tokens'));
  const events = () =>
    opened.parent.comments.map(({ author, body }) => ({
      author,
      event: parseEventComment({ body, url: '' })!,
    }));
  const revisions = () =>
    events().filter(({ event }) => event.type === 'manifest.revised' && event.rev > 1);
  const prechecks = () => readSection(github.issues[1]!.body, 'precheck:api') ?? '';
  const downloads = () => sent.filter((line) => line.includes('/tarball/'));
  const recorded = () => readFile(record, 'utf8').catch(() => '');

  return {
    ...opened,
    meta,
    sent,
    lines,
    push,
    fix,
    changes,
    events,
    revisions,
    prechecks,
    downloads,
    recorded,
  };
}

describe('Push refresh', () => {
  it('Push to a release source branch', async () => {
    const app = await setup();
    app.fix();

    await app.push('acme/demo-api', 'refs/heads/develop');

    const [revision, ...others] = app.revisions();
    expect(others).toEqual([]);
    expect(revision!.author).toBe(BOT);
    expect(revision!.event).toMatchObject({ rev: 2, repos: [{ repo: 'api', new_sha: FIX }] });
    // Nobody asked for it, so nobody is named.
    for (const { event } of app.events().slice(1)) expect(event).not.toHaveProperty('actor');
    const manifest = parseManifest(app.parent.body, { repo: META, number: 1 });
    expect(manifest).toMatchObject({ rev: 2, repos: { api: { sha: FIX } } });
    expect(app.lines).toContain(
      'info: acme/demo-meta#1: refreshed; manifest rev 2, 1 repo(s) moved',
    );
  });

  it('Push to an unrelated branch', async () => {
    const app = await setup();
    app.fix();

    await app.push('acme/demo-api', 'refs/heads/feature/x');

    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
    expect(app.downloads()).toEqual([]);
    expect(await app.recorded()).toBe('');
  });

  it('a tag and a deleted branch ask GitHub for nothing', async () => {
    const app = await setup();

    await app.push('acme/demo-api', 'refs/tags/develop');
    await app.push('acme/demo-api', 'refs/heads/develop', { deleted: true });

    expect(app.sent.filter((line) => !line.endsWith('/access_tokens'))).toEqual([]);
  });

  it('A repeat delivery writes nothing', async () => {
    const app = await setup();
    app.fix();
    await app.push('acme/demo-api', 'refs/heads/develop');
    app.sent.length = 0;
    app.github.writes.length = 0;

    await app.push('acme/demo-api', 'refs/heads/develop');

    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
    expect(app.downloads()).toEqual([]);
  });

  it('Config change in the meta repo', async () => {
    const app = await setup({ central: null });
    app.fix();
    // Not a meta repo yet, and the index remembers that.
    await app.push('acme/demo-api', 'refs/heads/develop');
    app.meta.central = CENTRAL;
    await app.push(META, 'refs/heads/main', { commits: [{ modified: ['README.md'] }] });
    await app.push(META, 'refs/heads/other', { commits: [{ added: ['mishka.yml'] }] });
    await app.push('acme/demo-api', 'refs/heads/develop');
    expect(app.revisions()).toEqual([]);

    await app.push(META, 'refs/heads/main', { commits: [{ added: ['mishka.yml'] }] });
    await app.push('acme/demo-api', 'refs/heads/develop');

    expect(app.revisions()).toHaveLength(1);
  });
});

describe('App hook workspace', () => {
  it('Hook runs from the snapshot', async () => {
    const app = await setup();
    app.fix();

    await app.push('acme/demo-api', 'refs/heads/develop');

    expect(app.prechecks()).toContain('all flags off, says the snapshot');
    // The config and the files are of one commit.
    expect(app.sent).toContain(`GET /repos/${META}/contents/mishka.yml?ref=${META_SHA}`);
    expect(app.downloads()).toEqual([`GET /repos/${META}/tarball/${META_SHA}`]);
    const [directory] = (await app.recorded()).split('\n');
    expect(directory).toContain('mishka-hooks-');
    await expect(stat(directory!)).rejects.toThrow('ENOENT');
  });

  it('Secrets are not passed to hooks', async () => {
    const app = await setup();
    app.fix();

    await app.push('acme/demo-api', 'refs/heads/develop');

    const env = await app.recorded();
    expect(env).toContain('MISHKA_HOOK_INPUT=');
    expect(env).not.toContain('MISHKA_PRIVATE_KEY');
    expect(env).not.toContain('MISHKA_WEBHOOK_SECRET');
    expect(env).not.toContain('PRIVATE KEY');
    expect(env).not.toContain(SECRET);
    expect(env).not.toContain('ghs_');
  });

  it('Hooks turned off', async () => {
    const app = await setup({ hooks: 'off' });
    app.fix();

    await app.push('acme/demo-api', 'refs/heads/develop');

    expect(app.prechecks()).toMatch(
      /- \[ \] .*Feature flags.*Run "Feature flags" locally: the App does not run hooks here/,
    );
    expect(app.downloads()).toEqual([]);
    expect(await app.recorded()).toBe('');
  });
});
