/**
 * The workflow run handler (#57), driven through the signed webhook server against a GitHub
 * that remembers. No network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import type { Server } from 'node:http';
import {
  appJwtAuth,
  createGitHubClient,
  parseEventComment,
  readSection,
  syncDeploys,
} from '@mishka/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META } from '../../core/test/helpers/fake-github.js';
import { openedRelease } from '../../core/test/helpers/releases.js';
import { workflowRunHandler } from '../src/handlers/workflow-run.js';
import { HandlerRegistry, installationClients } from '../src/registry.js';
import { createRuntime, keyFor } from '../src/runtime.js';
import { captureLogger, startServer, stopServer } from './helpers.js';

/** Every way of starting a process: syncing on the server must use none. */
const processes = vi.hoisted(() => ({
  exec: vi.fn(),
  execFile: vi.fn(),
  execFileSync: vi.fn(),
  execSync: vi.fn(),
  fork: vi.fn(),
  spawn: vi.fn(),
  spawnSync: vi.fn(),
}));
vi.mock('node:child_process', () => processes);

const BOT = 'mishka[bot]';
const INSTALLATION = 7001;
const SHA = 'e'.repeat(40);

/** The command gate and the hooks are there to show that nothing runs them. */
const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - { type: command, id: cr-approved, run: check_cr.sh, label: CR approved }
repos:
  - { name: web, repo: acme/demo-web, source: develop, target: main, deploy: { workflow: deploy.yml } }
deploy_order: [web]
`;

const HOOKS = `
version: 1
prechecks:
  - { type: command, run: ./never.sh, label: Never run }
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(stopServer));
  for (const spy of Object.values(processes)) spy.mockClear();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Release 1.4.0 open, and `mishka-app` serving its installation. */
async function setup() {
  const repoFiles: Record<string, string> = {};
  const opened = await openedRelease(CENTRAL, { repoFiles });
  const { github } = opened;
  repoFiles['demo-web'] = HOOKS;
  // From here on, what is written is written by the App.
  github.writer.login = BOT;

  /** Every request the App sends, as `METHOD /path`. */
  const sent: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    sent.push(`${method} ${path}`);
    let response: Response | undefined;
    if (path === `/app/installations/${INSTALLATION}/access_tokens`) {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (path === '/installation/repositories') {
      const names = [META, 'acme/demo-web'];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path === `/repos/${META}/contents/mishka.yml`) {
      const content = Buffer.from(CENTRAL).toString('base64');
      response = json(200, { type: 'file', encoding: 'base64', content });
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
  const handlers = new HandlerRegistry().on(
    'workflow_run',
    'completed',
    workflowRunHandler(runtime),
  );
  const started = await startServer(undefined, { handlers, clientFor, logger });
  servers.push(started.server);

  let deliveries = 0;
  /** Delivers a signed `workflow_run` and waits until the App is done with it. */
  async function workflowRun(file: string, repo = 'acme/demo-web') {
    const done = () => lines.filter((line) => /deploy run\(s\)|concerns no release/.test(line));
    const before = done().length;
    const { status } = await started.deliver({
      event: 'workflow_run',
      id: `delivery-${(deliveries += 1)}`,
      payload: {
        action: 'completed',
        installation: { id: INSTALLATION },
        repository: { full_name: repo },
        // Nothing here but the path may be believed.
        workflow_run: {
          id: 999,
          path: `.github/workflows/${file}`,
          head_sha: '0'.repeat(40),
          conclusion: 'failure',
        },
      },
    });
    expect(status).toBe(202);
    await vi.waitFor(() => expect(done()).toHaveLength(before + 1));
    expect(lines.filter((line) => line.startsWith('error:'))).toEqual([]);
  }

  const run = () =>
    github.runs.push({
      repo: 'demo-web',
      id: 1,
      sha: SHA,
      environment: 'uat',
      updatedAt: '2026-12-13T13:01:00Z',
    });

  const deployComments = () =>
    opened.parent.comments.filter((comment) =>
      parseEventComment({ body: comment.body, url: '' })?.type.startsWith('deploy.'),
    );

  /** Requests that change something; asking for an installation token changes nothing. */
  const changes = () =>
    sent.filter((line) => !line.startsWith('GET ') && !line.endsWith('/access_tokens'));

  return { ...opened, sent, lines, workflowRun, run, deployComments, changes };
}

describe('Run sync', () => {
  it('Deploy workflow finished', async () => {
    const app = await setup();
    app.run();

    await app.workflowRun('deploy.yml');

    const [comment, ...others] = app.deployComments();
    expect(others).toEqual([]);
    expect(comment!.author).toBe(BOT);
    const event = parseEventComment({ body: comment!.body, url: '' })!;
    // What GitHub says of the run, not what the payload said.
    expect(event).toMatchObject({
      type: 'deploy.run',
      repo: 'web',
      environment: 'uat',
      run_id: 1,
      sha: SHA,
      conclusion: 'success',
    });
    expect(event).not.toHaveProperty('actor');
    expect(readSection(app.deploy.body, 'deploy:uat')).toMatch(/^- \[x\] .*\[web\]\(/m);
    expect(app.sent).not.toContain('GET /user');
    for (const spy of Object.values(processes)) expect(spy).not.toHaveBeenCalled();
  });

  it('Non-deploy workflow', async () => {
    const app = await setup();
    app.run();

    await app.workflowRun('ci.yml');

    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
    expect(app.sent.filter((line) => line.includes('/actions/'))).toEqual([]);
  });

  it('Run already recorded', async () => {
    const app = await setup();
    app.run();
    // A person ran `mishka sync` before the webhook arrived.
    app.github.writer.login = 'octocat';
    const at = '2026-12-13T15:00:00.000Z';
    await syncDeploys(app.client, app.config, await app.release(), { at, actor: 'octocat' });
    expect(app.deployComments()).toHaveLength(1);
    app.github.writes.length = 0;

    await app.workflowRun('deploy.yml');

    expect(app.lines).toContain('info: acme/demo-meta#1: recorded 0 deploy run(s)');
    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
  });

  it('Run already recorded: by the App itself, whose events it trusts', async () => {
    const app = await setup();
    app.run();
    await app.workflowRun('deploy.yml');
    app.github.writes.length = 0;
    app.sent.length = 0;

    await app.workflowRun('deploy.yml');

    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
    expect(app.deployComments()).toHaveLength(1);
  });

  it('writes nothing once the release is no longer open', async () => {
    const app = await setup();
    app.run();
    const release = await app.release();
    app.parent.closed = 'completed';
    const { logger, lines } = captureLogger();
    const runtime = createRuntime({
      clientFor: async () => app.client,
      jwtClient: app.client,
      logger,
    });
    const key = keyFor(release.repo, release.issue.number);

    await workflowRunHandler(runtime).handle({
      eventName: 'workflow_run',
      deliveryId: 'closed',
      payload: {},
      key,
      client: app.client,
      signal: new AbortController().signal,
    });

    expect(app.github.writes).toEqual([]);
    expect(lines).toEqual([`info: ${key}: the release is no longer open; nothing was synced`]);
  });
});
