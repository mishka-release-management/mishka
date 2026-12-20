/**
 * The deployment protection handler (#58), driven through the signed webhook server against a
 * GitHub that remembers. No network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import type { Server } from 'node:http';
import {
  appJwtAuth,
  createGitHubClient,
  promoteRelease,
  refreshRelease,
  type AuditEvent,
} from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, SHAS } from '../../core/test/helpers/fake-github.js';
import { NOW, openedRelease } from '../../core/test/helpers/releases.js';
import { protectionHandler } from '../src/handlers/protection.js';
import { HandlerRegistry, installationClients } from '../src/registry.js';
import { createRuntime, type Runtime } from '../src/runtime.js';
import { captureLogger, startServer, stopServer } from './helpers.js';

const INSTALLATION = 7001;
/** A second meta repo, there only when a test gives it a release list. */
const ZETA = 'acme/zeta-meta';
const RUN = 77;
const REPO = 'acme/demo-api';
const SHA = SHAS['demo-api']!;
const API = 'https://api.github.com';
const PATH = `/repos/${REPO}/actions/runs/${RUN}/deployment_protection_rule`;

const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - { type: signoff, approvers: ['@blaise'] }
      - { type: command, id: cr-approved, run: check_cr.sh, label: CR approved }
  - name: prod
repos:
  - { name: api, repo: acme/demo-api, source: develop, target: main, deploy: { workflow: deploy.yml } }
deploy_order: [api]
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map(stopServer));
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Answer {
  url: string;
  authorization: string | null;
  body: { environment_name: string; state: string; comment: string };
}

/** Release 1.4.0 open in uat, and `mishka-app` serving its installation. */
async function setup(
  wrap: (runtime: Runtime) => Runtime = (runtime) => runtime,
  server: { handlerTimeoutMs?: number } = {},
) {
  const opened = await openedRelease(CENTRAL);
  const { github } = opened;

  /** Every answer the App sent to a protection rule. */
  const answers: Answer[] = [];
  /** Every address the App sent anything to. */
  const sent: string[] = [];
  /** Set to refuse the request for a path, or the answer, with this status. */
  const refuse: { path?: string; status?: number } = {};
  const zeta: { issues?: () => Response } = {};
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    sent.push(url.href);
    let response: Response | undefined;
    if (refuse.path !== undefined && path.endsWith(refuse.path)) {
      response = json(refuse.status ?? 500, { message: 'Server Error' });
    } else if (path === `/app/installations/${INSTALLATION}/access_tokens`) {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (path === '/installation/repositories') {
      const names = [META, REPO, ...(zeta.issues ? [ZETA] : [])];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path === `/repos/${ZETA}/issues`) {
      response = zeta.issues!();
    } else if ([META, ZETA].some((meta) => path === `/repos/${meta}/contents/mishka.yml`)) {
      const content = Buffer.from(CENTRAL).toString('base64');
      response = json(200, { type: 'file', encoding: 'base64', content });
    } else if (method === 'POST' && path.endsWith('/deployment_protection_rule')) {
      answers.push({
        url: url.href,
        authorization: new Headers(init?.headers).get('authorization'),
        body: JSON.parse(init?.body as string) as Answer['body'],
      });
      response = new Response(null, { status: 204 });
    }
    if (!response) return github.fetch(input, init);
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  const { logger, lines } = captureLogger();
  const credentials = { appId: '1', privateKey };
  const options = { fetch, throttle: false, logger };
  const clientFor = installationClients(credentials, options);
  const jwtClient = await createGitHubClient({ ...options, auth: appJwtAuth(credentials) });
  const runtime = wrap(createRuntime({ clientFor, jwtClient, logger }));
  const handlers = new HandlerRegistry().on(
    'deployment_protection_rule',
    'requested',
    protectionHandler(runtime),
  );
  const started = await startServer(undefined, { handlers, clientFor, logger, ...server });
  servers.push(started.server);

  let deliveries = 0;
  const finished = () =>
    lines.filter((line) => /: (approved|rejected)$|not answered|failed|could not be/.test(line));

  /** Delivers a signed request for a deploy job and waits until the App is done with it. */
  async function deploy(environment: string, changes: Record<string, unknown> = {}) {
    const before = finished().length;
    const { status } = await started.deliver({
      event: 'deployment_protection_rule',
      id: `delivery-${(deliveries += 1)}`,
      payload: {
        action: 'requested',
        installation: { id: INSTALLATION },
        repository: { full_name: REPO },
        environment,
        deployment: { sha: SHA, environment },
        deployment_callback_url: `${API}${PATH}`,
        ...changes,
      },
    });
    expect(status).toBe(202);
    await vi.waitFor(() => expect(finished()).toHaveLength(before + 1));
  }

  /** Passes both uat gates and promotes to prod, as a release owner does. */
  async function promote() {
    opened.tick('uat');
    await promoteRelease(opened.client, opened.config, await opened.release(), {
      to: 'prod',
      at: NOW,
      actor: 'octocat',
      runHook: async (hook) => ({
        label: hook.label,
        status: 'pass',
        summary: 'approved',
        durationMs: 1,
      }),
    });
  }

  return { ...opened, answers, sent, refuse, zeta, lines, deploy, promote };
}

const only = (answers: Answer[]): Answer['body'] => {
  expect(answers).toHaveLength(1);
  return answers[0]!.body;
};

describe('Deployment protection', () => {
  it('Gates open', async () => {
    const app = await setup();

    await app.deploy('prod');

    expect(only(app.answers)).toEqual({
      environment_name: 'prod',
      state: 'rejected',
      comment:
        'release 1.4.0 is in uat; promote to prod first\n\nOpen gates:\n' +
        '- uat/signoff (signoff: blaise)\n- uat/cr-approved (command: CR approved)',
    });
    expect(app.github.writes).toEqual([]);
  });

  it('Gates passed', async () => {
    const app = await setup();
    await app.promote();
    app.github.writes.length = 0;

    await app.deploy('prod');

    expect(app.answers).toEqual([
      {
        url: `${API}${PATH}`,
        authorization: 'token ghs_REDACTED',
        body: {
          environment_name: 'prod',
          state: 'approved',
          comment: 'release 1.4.0, acme/demo-api at 9999999',
        },
      },
    ]);
    // No event is posted: the answer is on the run.
    expect(app.github.writes).toEqual([]);
  });

  it('SHA outside the manifest', async () => {
    const app = await setup();
    await app.promote();

    await app.deploy('prod', { deployment: { sha: '1'.repeat(40) } });

    expect(only(app.answers)).toMatchObject({
      state: 'rejected',
      comment: `expected ${SHA}, got ${'1'.repeat(40)}`,
    });
  });

  it('No open release', async () => {
    const app = await setup();
    app.parent.closed = 'completed';

    await app.deploy('prod');

    expect(only(app.answers)).toEqual({
      environment_name: 'prod',
      state: 'rejected',
      comment: 'no open release covers this deploy',
    });
  });

  it('No open release: for a repo that no meta repo lists', async () => {
    const app = await setup();
    const repo = 'acme/stray';

    await app.deploy('prod', {
      repository: { full_name: repo },
      deployment_callback_url: `${API}${PATH.replace(REPO, repo)}`,
    });

    expect(only(app.answers).comment).toBe('no open release covers this deploy');
  });

  it('First environment', async () => {
    const app = await setup();

    await app.deploy('UAT');

    // The environment is named as GitHub named it.
    expect(only(app.answers)).toMatchObject({ environment_name: 'UAT', state: 'approved' });
  });

  it('rejects prod again once a new revision has reset the gates', async () => {
    const app = await setup();
    await app.promote();
    const release = await app.release();
    app.parent.body = app.parent.body.replace('"rev":1', '"rev":2').replaceAll(SHA, '2'.repeat(40));
    app.comment({
      v: 1,
      type: 'manifest.revised',
      rev: release.manifest.rev + 1,
      repos: [{ repo: 'api', old_sha: SHA, new_sha: '2'.repeat(40) }],
      at: NOW,
    } satisfies AuditEvent);

    await app.deploy('prod', { deployment: { sha: '2'.repeat(40) } });

    expect(only(app.answers).state).toBe('rejected');
    expect(only(app.answers).comment).toContain('uat/cr-approved');
  });

  it('counts no gate record by someone who is not trusted', async () => {
    const app = await setup();
    app.parent.body = app.parent.body.replace('"env":"uat"', '"env":"prod"');
    for (const gate of ['signoff', 'cr-approved']) {
      app.comment({ v: 1, type: 'gate.passed', gate, environment: 'uat', at: NOW }, 'mallory');
    }

    await app.deploy('prod');

    expect(only(app.answers).state).toBe('rejected');
  });

  it('rejects a release recorded as cancelled whose issue is still open', async () => {
    const app = await setup();
    app.comment({ v: 1, type: 'release.cancelled', version: '1.4.0', reason: 'bad', at: NOW });

    await app.deploy('uat');

    expect(only(app.answers).comment).toBe('release 1.4.0 was cancelled');
  });
});

describe('Deployment protection fails closed', () => {
  it.each([
    ['another host', `https://api.github.com.evil.test${PATH}`],
    ['plain http', `http://api.github.com${PATH}`],
    ['a user in the address', `https://api.github.com@evil.test${PATH}`],
    ['a port', `https://api.github.com:8443${PATH}`],
    ['another repo', `${API}${PATH.replace('demo-api', 'other')}`],
    ['another path', `${API}/repos/${REPO}/issues`],
    ['a query', `${API}${PATH}?x=1`],
    ['dot segments', `${API}/repos/${REPO}/actions/runs/1/../2/deployment_protection_rule`],
    ['nothing', undefined],
  ])('sends nothing to a callback with %s', async (_what, url) => {
    const app = await setup();

    await app.deploy('uat', { deployment_callback_url: url });

    expect(app.answers).toEqual([]);
    expect(app.sent.filter((href) => !href.startsWith(`${API}/`))).toEqual([]);
    expect(app.lines.filter((line) => line.startsWith('error:'))).toHaveLength(1);
  });

  it('sends nothing for a payload that names no repository or environment', async () => {
    const app = await setup();

    await app.deploy('uat', { repository: {} });
    await app.deploy('uat', { environment: undefined });

    expect(app.answers).toEqual([]);
  });

  it('rejects a deployment that names no commit', async () => {
    const app = await setup();

    await app.deploy('uat', { deployment: {} });

    expect(only(app.answers).comment).toBe(`expected ${SHA}, got no commit`);
  });

  it.each([
    ['the release cannot be read', `/repos/${META}/issues`, 500],
    ['the gate records cannot be read', '/comments', 500],
    ['GitHub limits the App', `/repos/${META}/branches/main`, 429],
  ])('sends no answer when %s', async (_what, path, status) => {
    const app = await setup();
    Object.assign(app.refuse, { path, status });

    await app.deploy('uat');

    expect(app.answers).toEqual([]);
    expect(app.lines.some((line) => /^error: .*failed/.test(line))).toBe(true);
  });

  it('sends no answer once the run has taken too long', async () => {
    let load: Promise<unknown> | undefined;
    const slow = (runtime: Runtime): Runtime => ({
      ...runtime,
      load(client, key) {
        const loaded = new Promise((done) => setTimeout(done, 100)).then(() =>
          runtime.load(client, key),
        );
        load = loaded;
        return loaded;
      },
    });
    const app = await setup(slow, { handlerTimeoutMs: 20 });

    await app.deploy('uat');
    await load;
    // Long enough for the run to have gone on to answer, had it not stopped.
    await new Promise((done) => setTimeout(done, 100));

    expect(app.lines.at(-1)).toMatch(/^error: .*timed out/);
    expect(app.answers).toEqual([]);
  });

  it('logs an answer that cannot be sent', async () => {
    const app = await setup();
    Object.assign(app.refuse, { path: '/deployment_protection_rule', status: 422 });

    await app.deploy('uat');

    expect(app.lines.at(-1)).toMatch(
      new RegExp(`^error: run ${RUN} of ${REPO}: the answer could not be sent: `),
    );
  });
});

const UNRECORDED = "the manifest in the release issue doesn't match its trusted record";
const EDITED = '2'.repeat(40);

/** The body as it is after a revision moved the repo to `EDITED`, with or without the event. */
const revised = (body: string) => body.replace('"rev":1', '"rev":2').replaceAll(SHA, EDITED);

describe('Deployment protection trusts the event record', () => {
  const dropEvent = (app: Awaited<ReturnType<typeof setup>>, type: AuditEvent['type']) => {
    const at = app.events().findIndex((event) => event.type === type);
    expect(at).not.toBe(-1);
    app.parent.comments.splice(at, 1);
  };

  it('Manifest edited by hand', async () => {
    const app = await setup();
    app.parent.body = app.parent.body.replaceAll(SHA, EDITED);

    await app.deploy('uat', { deployment: { sha: EDITED } });

    expect(only(app.answers)).toMatchObject({ state: 'rejected', comment: UNRECORDED });
  });

  it('rejects an edited manifest whose event someone untrusted forged', async () => {
    const app = await setup();
    app.parent.body = revised(app.parent.body);
    app.comment(
      {
        v: 1,
        type: 'manifest.revised',
        rev: 2,
        repos: [{ repo: 'api', old_sha: SHA, new_sha: EDITED }],
        at: NOW,
      },
      'mallory',
    );

    await app.deploy('uat', { deployment: { sha: EDITED } });

    expect(only(app.answers).comment).toBe(UNRECORDED);
  });

  const UNCHANGED = (body: string) => body.replace('"status":"changed"', '"status":"unchanged"');

  it('does not abstain for a changed repo marked unchanged by hand', async () => {
    const app = await setup();
    app.parent.body = UNCHANGED(app.parent.body);

    await app.deploy('uat');

    expect(only(app.answers).comment).toBe(UNRECORDED);
  });

  it('does not abstain for a repo that a refresh moved, marked unchanged by hand', async () => {
    const app = await setup();
    const other = await openedRelease(CENTRAL, { unchanged: ['demo-api'] });
    app.parent.body = other.parent.body;
    app.parent.comments = other.parent.comments;
    app.github.heads['demo-api'] = EDITED;
    await refreshRelease(app.client, app.config, await app.release(), { at: NOW });
    app.parent.body = UNCHANGED(app.parent.body);

    await app.deploy('uat', { deployment: { sha: EDITED } });

    expect(only(app.answers).comment).toBe(UNRECORDED);
  });

  it.each(['release.opened', 'manifest.revised'] as const)(
    'rejects a release with no %s event',
    async (type) => {
      const app = await setup();
      dropEvent(app, type);

      await app.deploy('uat');

      expect(only(app.answers).comment).toBe(UNRECORDED);
    },
  );

  it('Revision not recorded: rejected until a refresh posts it', async () => {
    const app = await setup();
    // A refresh that wrote the revision and could not post its event.
    app.parent.body = revised(app.parent.body);
    app.github.heads['demo-api'] = EDITED;

    await app.deploy('uat', { deployment: { sha: EDITED } });
    expect(only(app.answers).comment).toBe(UNRECORDED);

    await refreshRelease(app.client, app.config, await app.release(), { at: NOW });
    app.answers.length = 0;
    await app.deploy('uat', { deployment: { sha: EDITED } });

    expect(only(app.answers).state).toBe('approved');
  });
});

describe('Deployment protection with several releases', () => {
  const THEIRS = '3'.repeat(40);

  /**
   * A second release that lists the repo, as of another meta repo, with its own issue and
   * record. It is opened for real, on its own GitHub, with `demo-api` at `sha`, or unchanged.
   * A `load` that throws stands for one that fails.
   */
  async function two({ sha = SHA, unchanged = false, fail = false } = {}) {
    const other = await openedRelease(CENTRAL, {
      unchanged: unchanged ? [REPO.split('/')[1]!] : [],
    });
    let second = 0;
    const app = await setup((runtime) => ({
      ...runtime,
      async releasesFor(installation, repo) {
        const [listed] = await runtime.releasesFor(installation, repo);
        return [listed!, { ...listed!, key: `${ZETA}#1` }];
      },
      async load(client, key) {
        if (key !== `${ZETA}#1`) return runtime.load(client, key);
        if (fail) throw new Error('unreadable');
        const real = await runtime.load(client, `${META}#1`);
        const { manifest } = await other.release();
        const issue = {
          ...real!.release.issue,
          number: second,
          body: app.github.issues[second - 1]!.body,
        };
        const repos = { api: { ...manifest.repos['api']!, sha } };
        return { ...real!, release: { ...real!.release, issue, manifest: { ...manifest, repos } } };
      },
    }));
    const { github } = app;
    second = github.issues.length + 1;
    const theirs = (text: string) => text.replaceAll(SHA, sha);
    const body = theirs(other.parent.body);
    github.issues.push({
      ...other.parent,
      number: second,
      body,
      // Not listed: in the real App it is in another repo.
      labels: [],
      comments: other.parent.comments.map((c) => ({ ...c, body: theirs(c.body) })),
      edits: [{ editor: 'octocat', body }],
    });
    return app;
  }

  it('Several releases: approves once when every one approves', async () => {
    const app = await two();

    await app.deploy('uat');

    expect(only(app.answers).state).toBe('approved');
  });

  it('Several releases: one approval is not enough', async () => {
    const app = await two({ sha: THEIRS });

    await app.deploy('uat', { deployment: { sha: THEIRS } });

    expect(only(app.answers)).toMatchObject({
      state: 'rejected',
      comment: `expected ${SHA}, got ${THEIRS}`,
    });
  });

  it('rejects once, with the reasons of all', async () => {
    const app = await two({ sha: THEIRS });

    await app.deploy('uat', { deployment: { sha: '4'.repeat(40) } });

    expect(only(app.answers).comment).toBe(
      `expected ${SHA}, got ${'4'.repeat(40)}\n\nexpected ${THEIRS}, got ${'4'.repeat(40)}`,
    );
  });

  it('sends no answer when one of them fails to load', async () => {
    const app = await two({ fail: true });

    await app.deploy('uat');

    expect(app.answers).toEqual([]);
  });

  it('Unchanged in one release: the others decide', async () => {
    const app = await two({ unchanged: true });

    await app.deploy('uat');

    expect(only(app.answers)).toMatchObject({
      state: 'approved',
      comment: 'release 1.4.0, acme/demo-api at 9999999',
    });
  });

  it('does not count an unchanged release in a rejection', async () => {
    const app = await two({ unchanged: true });

    await app.deploy('uat', { deployment: { sha: THEIRS } });

    expect(only(app.answers).comment).toBe(`expected ${SHA}, got ${THEIRS}`);
  });

  it('finds no release when none of them changes the repo', async () => {
    const app = await setup();
    const other = await openedRelease(CENTRAL, { unchanged: ['demo-api'] });
    app.parent.body = other.parent.body;
    app.parent.comments = other.parent.comments;

    await app.deploy('uat');

    expect(only(app.answers)).toMatchObject({
      state: 'rejected',
      comment: 'no open release covers this deploy',
    });
  });

  const listed = (bodies: string[]) => () =>
    json(
      200,
      bodies.map((body, index) => ({
        number: index + 1,
        id: index + 1,
        title: 'Release 1.4.0',
        body,
        state: 'open',
        html_url: `https://github.com/${ZETA}/issues/${index + 1}`,
        updated_at: NOW,
      })),
    );

  it.each([
    ['GitHub refuses to show it', () => () => json(403, { message: 'Forbidden' })],
    ['two releases are open there', (body: string) => listed([body, body])],
    ['its manifest is damaged', () => listed(['<!-- mishka:manifest {'])],
  ])('does not approve alone when another meta repo is skipped as %s', async (_why, issues) => {
    const app = await setup();
    app.zeta.issues = issues(app.parent.body);

    await app.deploy('uat');

    expect(only(app.answers)).toMatchObject({
      state: 'rejected',
      comment: 'an open release that lists this repo could not be read',
    });
  });

  it('approves when the other meta repo has no open release', async () => {
    const app = await setup();
    app.zeta.issues = listed([]);

    await app.deploy('uat');

    expect(only(app.answers).state).toBe('approved');
  });
});
