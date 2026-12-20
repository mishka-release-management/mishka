/**
 * The scheduled reconcile (#59), against a GitHub that remembers and counts its writes. No
 * network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import type { Server } from 'node:http';
import {
  appJwtAuth,
  createGitHubClient,
  parseEventComment,
  parseManifest,
  readSection,
} from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, SHAS } from '../../core/test/helpers/fake-github.js';
import { openedRelease } from '../../core/test/helpers/releases.js';
import { pushHandler } from '../src/handlers/push.js';
import { ReleaseQueue } from '../src/queue.js';
import { startReconcile } from '../src/reconcile.js';
import { HandlerRegistry, installationClients, type Handler } from '../src/registry.js';
import { createRuntime, keyFor } from '../src/runtime.js';
import { captureLogger, deferred, settle, startServer, stopServer } from './helpers.js';

const BOT = 'mishka[bot]';
const INSTALLATION = 7001;
const OTHER_META = 'acme/broken-1-meta';
/** The first read of a broken release's load. */
const BROKEN_LOAD = /^GET \/repos\/acme\/broken-\d-meta$/;
const FIX = '1'.repeat(40);
const RUN_SHA = 'e'.repeat(40);
const API_SHA = SHAS['demo-api']!;
const WAITING_RUN = 77;
const INTERVAL = 60 * 60 * 1000;
const TIMEOUT = 5 * 60 * 1000;

const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - { type: signoff, approvers: ['@blaise'] }
repos:
  - { name: api, repo: acme/demo-api, source: develop, target: main }
  - { name: web, repo: acme/demo-web, source: develop, target: main, deploy: { workflow: deploy.yml } }
deploy_order: [api, web]
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const servers: Server[] = [];
const stops: (() => void)[] = [];
/** Requests held back, which must not outlive their test. */
const held: (() => void)[] = [];

afterEach(async () => {
  stops.splice(0).forEach((stop) => stop());
  held.splice(0).forEach((release) => release());
  await Promise.all(servers.splice(0).map(stopServer));
  vi.useRealTimers();
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Only the timers the scheduler and its deadlines use: the fake GitHub needs the rest. */
const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

/** Lets promises run until `done`, without moving any timer. */
async function until(done: () => boolean): Promise<void> {
  for (let turn = 0; turn < 2000 && !done(); turn += 1) await settle();
  expect(done()).toBe(true);
}

interface SetupOptions {
  /** The installations GitHub lists, in order. */
  installations?: { id: number; suspended_at?: string }[];
  /** More meta repos, listed first, whose releases can be found but not loaded. */
  broken?: number;
  concurrency?: number;
}

/** Release 1.4.0 open and current, and everything `startReconcile` needs. */
async function setup({
  installations = [{ id: INSTALLATION }],
  broken = 0,
  concurrency,
}: SetupOptions = {}) {
  const opened = await openedRelease(CENTRAL);
  const { github } = opened;
  // From here on, what is written is written by the App.
  github.writer.login = BOT;

  /** Every request the App sends, as `METHOD /path`. */
  const sent: string[] = [];
  /** Set to make listing the installations fail. */
  const outage = { listing: false };
  /** The deploy jobs held on a protection rule, in demo-api. */
  const waiting: { run: number; sha: string; environment: string }[] = [];
  /** The slugs of the Apps whose rule gates each environment; Mishka's gates uat. */
  const rules: Record<string, string[]> = { uat: ['mishka'] };
  /** Every answer the App sent to a protection rule. */
  const answers: {
    path: string;
    body: { environment_name: string; state: string; comment: string };
  }[] = [];
  /** What GitHub says to an answer. */
  const answering = { status: 204 };
  /** A request whose line matches waits for its gate. */
  const gates: { line: RegExp; open: Promise<void> }[] = [];
  const hold = (line: RegExp) => {
    const gate = deferred();
    gates.push({ line, open: gate.promise });
    held.push(gate.resolve);
    return () => {
      gates.length = 0;
      gate.resolve();
    };
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    const line = `${method} ${path}`;
    sent.push(line);
    await gates.find((gate) => gate.line.test(line))?.open;
    let response: Response | undefined;
    if (path === `/app/installations/${INSTALLATION}/access_tokens`) {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (method === 'GET' && /^\/repos\/acme\/demo-[a-z]+\/actions\/runs$/.test(path)) {
      const held = (path.includes('demo-api') ? waiting : []).map(({ run, sha }) => ({
        id: run,
        head_sha: sha,
        status: 'waiting',
      }));
      response = json(200, { total_count: held.length, workflow_runs: held });
    } else if (method === 'GET' && path.endsWith('/pending_deployments')) {
      const run = Number(path.split('/').at(-2));
      const held = waiting.filter((job) => job.run === run);
      response = json(
        200,
        held.map(({ environment }) => ({ environment: { id: 1, name: environment } })),
      );
    } else if (method === 'GET' && path.endsWith('/deployment_protection_rules')) {
      const environment = path.split('/').at(-2)!;
      const apps = (rules[environment] ?? []).map((slug) => ({
        id: 1,
        enabled: true,
        app: { slug },
      }));
      response = json(200, {
        total_count: apps.length,
        custom_deployment_protection_rules: apps,
      });
    } else if (method === 'POST' && path.endsWith('/deployment_protection_rule')) {
      answers.push({ path, body: JSON.parse(init?.body as string) as never });
      response =
        answering.status === 204
          ? new Response(null, { status: 204 })
          : json(answering.status, { message: 'Unprocessable Entity' });
    } else if (path === '/app/installations') {
      response = outage.listing ? json(500, { message: 'Server Error' }) : json(200, installations);
    } else if (path === '/installation/repositories') {
      const others = Array.from({ length: broken }, (_, i) => `acme/broken-${i + 1}-meta`);
      const names = [...others, META, 'acme/demo-api', 'acme/demo-web'];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path.endsWith('-meta/contents/mishka.yml')) {
      const content = Buffer.from(CENTRAL).toString('base64');
      response = json(200, { type: 'file', encoding: 'base64', content });
    } else if (/^\/repos\/acme\/broken-\d-meta\/issues$/.test(path)) {
      const { body, title } = opened.parent;
      response = json(200, [{ number: 1, id: 1, title, body, state: 'open', labels: [] }]);
    } else if (path.startsWith('/repos/acme/broken-')) {
      // The text of an error is logged, so a token in it must not be.
      response = json(500, { message: 'broken ghs_REDACTEDsecret' });
    }
    if (!response) return github.fetch(input, init);
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  const { logger, lines } = captureLogger();
  const credentials = { appId: '1', privateKey };
  const options = { fetch, throttle: false, logger };
  const clientFor = installationClients(credentials, options);
  const jwtClient = await createGitHubClient({ ...options, auth: appJwtAuth(credentials) });
  const runtime = createRuntime({ clientFor, jwtClient, logger, env: {} });
  const queue = new ReleaseQueue();

  const start = () => {
    const stop = startReconcile({
      runtime,
      jwtClient,
      clientFor,
      queue,
      intervalMs: INTERVAL,
      ...(concurrency !== undefined && { concurrency }),
      logger,
    });
    stops.push(stop);
    return stop;
  };
  const finished = () => lines.filter((line) => line.startsWith('debug: Reconcile: finished'));
  const errors = () => lines.filter((line) => line.startsWith('error:'));
  const ticked = (count = 1) => until(() => finished().length >= count);

  const listed = () => sent.filter((line) => line === 'GET /app/installations').length;
  /**
   * Requests that change something. Asking for an installation token changes nothing, and nor
   * does a GraphQL query; a mutation would still show in `github.writes`.
   */
  const changes = () =>
    sent.filter(
      (line) =>
        !line.startsWith('GET ') && !line.endsWith('/access_tokens') && line !== 'POST /graphql',
    );
  const events = () =>
    opened.parent.comments.map(({ author, body }) => ({
      author,
      event: parseEventComment({ body, url: '' })!,
    }));
  const ofType = (type: string) => events().filter(({ event }) => event.type === type);
  const revisions = () =>
    events().filter(({ event }) => event.type === 'manifest.revised' && event.rev > 1);
  const manifest = () => parseManifest(opened.parent.body, { repo: META, number: 1 });
  const run = () =>
    github.runs.push({
      repo: 'demo-web',
      id: 1,
      sha: RUN_SHA,
      environment: 'uat',
      updatedAt: '2026-12-13T13:01:00Z',
    });

  return {
    ...opened,
    sent,
    lines,
    waiting,
    rules,
    answers,
    answering,
    hold,
    outage,
    queue,
    runtime,
    clientFor,
    logger,
    start,
    ticked,
    errors,
    listed,
    changes,
    ofType,
    revisions,
    manifest,
    run,
  };
}

const KEY = keyFor(META, 1);

describe('Reconcile', () => {
  it('Missed push', async () => {
    fakeTimers();
    const app = await setup();
    // Pushed while the service was down.
    app.github.heads['demo-api'] = FIX;

    app.start();
    await app.ticked();

    expect(app.errors()).toEqual([]);
    const [revision, ...others] = app.revisions();
    expect(others).toEqual([]);
    expect(revision!.author).toBe(BOT);
    expect(revision!.event).toMatchObject({ rev: 2, repos: [{ repo: 'api', new_sha: FIX }] });
    expect(revision!.event).not.toHaveProperty('actor');
    expect(app.manifest()).toMatchObject({ rev: 2, repos: { api: { sha: FIX } } });
  });

  it('Nothing missed', async () => {
    fakeTimers();
    const app = await setup();

    app.start();
    await app.ticked();

    expect(app.errors()).toEqual([]);
    expect(app.lines).toContain(`info: ${KEY}: refreshed; manifest rev 1, 0 repo(s) moved`);
    expect(app.lines).toContain(`info: ${KEY}: recorded 0 deploy run(s)`);
    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
  });

  it('Nothing missed: after a tick that had work to do, the next writes nothing', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    app.run();
    app.start();
    await app.ticked();
    // One tick both revised the manifest and recorded the run.
    expect(app.errors()).toEqual([]);
    expect(app.revisions()).toHaveLength(1);
    expect(app.ofType('deploy.run')).toHaveLength(1);
    app.sent.length = 0;
    app.github.writes.length = 0;

    await vi.advanceTimersByTimeAsync(INTERVAL);
    await app.ticked(2);

    expect(app.errors()).toEqual([]);
    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
  });

  it('Reconcile records a missed tick', async () => {
    fakeTimers();
    const app = await setup();
    // Ticked while the service was down: no webhook ever says so.
    app.tick('uat');

    app.start();
    await app.ticked();

    expect(app.errors()).toEqual([]);
    const [posted, ...others] = app.ofType('gate.passed');
    expect(others).toEqual([]);
    expect(posted!.author).toBe(BOT);
    expect(posted!.event).toMatchObject({ gate: 'signoff', environment: 'uat', actor: 'blaise' });
  });

  it('a failure to record gates is logged after the deploy run is recorded', async () => {
    fakeTimers();
    const app = await setup();
    app.tick('uat');
    app.run();
    app.github.failures.when = (method, path, body) =>
      method === 'POST' &&
      path.endsWith('/issues/1/comments') &&
      JSON.stringify(body).includes('gate.passed');

    app.start();
    await app.ticked();

    expect(app.errors()).toHaveLength(1);
    expect(app.errors()[0]).toContain(`Reconcile: ${KEY} gates failed:`);
    expect(app.ofType('deploy.run')).toHaveLength(1);

    // The next tick posts what was lost.
    app.github.failures.when = undefined;
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await app.ticked(2);
    expect(app.ofType('gate.passed')).toHaveLength(1);
  });

  describe('waiting deploys', () => {
    const waitingJob = (app: Awaited<ReturnType<typeof setup>>, environment = 'uat') =>
      app.waiting.push({ run: WAITING_RUN, sha: API_SHA, environment });

    it('Request missed during a restart', async () => {
      fakeTimers();
      const app = await setup();
      // Asked while the service was down, and never asked again.
      waitingJob(app);

      app.start();
      await app.ticked();

      expect(app.errors()).toEqual([]);
      expect(app.answers).toEqual([
        {
          path: `/repos/acme/demo-api/actions/runs/${WAITING_RUN}/deployment_protection_rule`,
          body: {
            environment_name: 'uat',
            state: 'approved',
            comment: `release 1.4.0, acme/demo-api at ${API_SHA.slice(0, 7)}`,
          },
        },
      ]);
    });

    it('Request missed during a restart: a deploy of the wrong commit is rejected', async () => {
      fakeTimers();
      const app = await setup();
      app.waiting.push({ run: WAITING_RUN, sha: FIX, environment: 'uat' });

      app.start();
      await app.ticked();

      expect(app.errors()).toEqual([]);
      const [answer, ...others] = app.answers;
      expect(others).toEqual([]);
      expect(answer!.body).toMatchObject({ state: 'rejected' });
      expect(answer!.body.comment).toContain(`expected ${API_SHA}, got ${FIX}`);
    });

    it('Nothing waiting', async () => {
      fakeTimers();
      const app = await setup();

      app.start();
      await app.ticked();

      expect(app.errors()).toEqual([]);
      expect(app.sent.some((line) => line === 'GET /repos/acme/demo-api/actions/runs')).toBe(true);
      expect(app.answers).toEqual([]);
      expect(app.changes()).toEqual([]);
      expect(app.github.writes).toEqual([]);
    });

    it('a job that another rule holds is left alone', async () => {
      fakeTimers();
      const app = await setup();
      app.rules['uat'] = ['some-other-app'];
      waitingJob(app);

      app.start();
      await app.ticked();

      expect(app.errors()).toEqual([]);
      expect(app.changes()).toEqual([]);
    });

    it('a job already answered is not an error, and is answered once a pass', async () => {
      fakeTimers();
      const app = await setup();
      app.answering.status = 422;
      waitingJob(app);

      app.start();
      await app.ticked();

      expect(app.errors()).toEqual([]);
      expect(app.answers).toHaveLength(1);
    });

    it('a failed answer is logged, and tried again by the next pass', async () => {
      fakeTimers();
      const app = await setup();
      app.answering.status = 500;
      waitingJob(app);

      app.start();
      await app.ticked();
      expect(app.errors()).toHaveLength(1);
      expect(app.errors()[0]).toContain(
        `run ${WAITING_RUN} of acme/demo-api could not be answered`,
      );

      app.answering.status = 204;
      await vi.advanceTimersByTimeAsync(INTERVAL);
      await app.ticked(2);
      expect(app.answers.at(-1)!.body.state).toBe('approved');
    });
  });

  it('Missed deploy run', async () => {
    fakeTimers();
    const app = await setup();
    app.run();

    app.start();
    await app.ticked();

    expect(app.errors()).toEqual([]);
    const [posted, ...others] = app.ofType('deploy.run');
    expect(others).toEqual([]);
    expect(posted!.author).toBe(BOT);
    expect(posted!.event).toMatchObject({ repo: 'web', run_id: 1, sha: RUN_SHA });
    expect(posted!.event).not.toHaveProperty('actor');
    expect(readSection(app.deploy.body, 'deploy:uat')).toMatch(/^- \[x\] .*\[web\]\(/m);
  });

  it('Reconcile waits for webhook work', async () => {
    const app = await setup();
    const real = pushHandler(app.runtime);
    const pushing = deferred();
    held.push(pushing.resolve);
    let running = false;
    const push: Handler = {
      keyOf: real.keyOf,
      async handle(context) {
        running = true;
        await pushing.promise;
        await real.handle(context);
        app.lines.push('push handler done');
      },
    };
    const started = await startServer(undefined, {
      handlers: new HandlerRegistry().on('push', '*', push),
      clientFor: app.clientFor,
      logger: app.logger,
      queue: app.queue,
    });
    servers.push(started.server);
    app.github.heads['demo-api'] = FIX;
    await started.deliver({
      event: 'push',
      payload: {
        ref: 'refs/heads/develop',
        installation: { id: INSTALLATION },
        repository: { full_name: 'acme/demo-api', default_branch: 'develop' },
        commits: [],
      },
    });
    await vi.waitFor(() => expect(running).toBe(true));

    app.start();
    // The reconcile finds the release, and then only waits.
    await vi.waitFor(() =>
      expect(app.sent.filter((line) => line === `GET /repos/${META}/issues`)).toHaveLength(2),
    );
    for (let turn = 0; turn < 100; turn += 1) await settle();
    expect(app.changes()).toEqual([]);
    expect(app.lines.filter((line) => line.includes('refreshed;'))).toEqual([]);

    pushing.resolve();
    await app.ticked();

    const order = app.lines.filter((line) => /push handler done|refreshed;|recorded/.test(line));
    expect(order).toEqual([
      `info: ${KEY}: refreshed; manifest rev 2, 1 repo(s) moved`,
      'push handler done',
      `info: ${KEY}: refreshed; manifest rev 2, 0 repo(s) moved`,
      `info: ${KEY}: recorded 0 deploy run(s)`,
    ]);
    expect(app.revisions()).toHaveLength(1);
    expect(app.errors()).toEqual([]);
  });

  it('ticks never overlap: the next is timed from the end of the last', async () => {
    fakeTimers();
    const app = await setup();
    // Held in the queued work itself, which the tick waits for.
    const release = app.hold(/compare|branches\/develop/);

    app.start();
    await until(() => app.sent.some((line) => line.endsWith('branches/develop')));
    await vi.advanceTimersByTimeAsync(TIMEOUT - 1);
    expect(app.listed()).toBe(1);
    release();
    await app.ticked();

    await vi.advanceTimersByTimeAsync(INTERVAL - 1);
    expect(app.listed()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await app.ticked(2);
    expect(app.listed()).toBe(2);
  });

  it('stop() between ticks ends the schedule', async () => {
    fakeTimers();
    const app = await setup();
    const stop = app.start();
    await app.ticked();

    stop();
    await vi.advanceTimersByTimeAsync(3 * INTERVAL);

    expect(app.listed()).toBe(1);
  });

  it('stop() during a tick starts no more work and schedules nothing', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    const release = app.hold(/GET \/repos\/acme\/demo-meta\/issues$/);
    const stop = app.start();
    await until(() => app.sent.includes(`GET /repos/${META}/issues`));

    stop();
    release();
    await app.ticked();
    await vi.advanceTimersByTimeAsync(3 * INTERVAL);

    expect(app.listed()).toBe(1);
    expect(app.changes()).toEqual([]);
  });

  it('a release that fails does not stop the others, and its token is not logged', async () => {
    fakeTimers();
    const app = await setup({ broken: 1 });
    app.github.heads['demo-api'] = FIX;

    app.start();
    await app.ticked();

    expect(app.revisions()).toHaveLength(1);
    expect(app.errors()).toHaveLength(1);
    expect(app.errors()[0]).toContain(`Reconcile: ${OTHER_META}#1 failed:`);
    expect(app.errors()[0]).not.toContain('ghs_');
  });

  it('an installation that fails does not stop the others; a suspended one is left', async () => {
    fakeTimers();
    const app = await setup({
      installations: [
        { id: 6999 },
        { id: 6998, suspended_at: '2026-12-01T00:00:00Z' },
        { id: INSTALLATION },
      ],
    });
    app.github.heads['demo-api'] = FIX;

    app.start();
    await app.ticked();

    expect(app.revisions()).toHaveLength(1);
    expect(app.errors()).toHaveLength(1);
    expect(app.errors()[0]).toContain('Reconcile: installation 6999 failed:');
    expect(app.sent.filter((line) => line.includes('6998'))).toEqual([]);
  });

  it('a tick that cannot list the installations is logged, and the next one runs', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    app.outage.listing = true;

    app.start();
    await until(() => app.errors().length === 1);
    expect(app.errors()[0]).toContain('Reconcile: listing the installations failed:');

    app.outage.listing = false;
    await vi.advanceTimersByTimeAsync(INTERVAL);
    await app.ticked();
    expect(app.revisions()).toHaveLength(1);
  });

  it('a release that takes too long is abandoned, and writes nothing afterwards', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    // The refresh's first read of the record, ahead of everything it writes.
    const release = app.hold(/issues\/1\/comments$/);
    app.start();
    await until(() => app.sent.some((line) => line.endsWith('issues/1/comments')));

    await vi.advanceTimersByTimeAsync(TIMEOUT);
    await app.ticked();
    expect(app.errors()).toEqual([
      `error: Reconcile: ${KEY} failed: TimeoutError: timed out after ${TIMEOUT} ms`,
    ]);
    release();
    for (let turn = 0; turn < 200; turn += 1) await settle();
    expect(app.changes()).toEqual([]);
    expect(app.sent.filter((line) => line.includes('/actions/'))).toEqual([]);
  });

  it('Refresh fails', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    app.run();
    // The revision cannot be written.
    app.github.failures.when = (method, path) => method === 'PATCH' && path.endsWith('/issues/1');

    app.start();
    await app.ticked();

    expect(app.errors()).toHaveLength(1);
    expect(app.errors()[0]).toContain(`Reconcile: ${KEY} refresh failed:`);
    expect(app.revisions()).toEqual([]);
    expect(app.ofType('deploy.run')).toHaveLength(1);
    expect(app.lines).toContain(`info: ${KEY}: recorded 1 deploy run(s)`);
  });

  it('a release closed by the time its refresh failed is not synced', async () => {
    fakeTimers();
    const app = await setup();
    app.github.heads['demo-api'] = FIX;
    app.run();
    app.github.failures.when = (method, path) => {
      if (method !== 'PATCH' || !path.endsWith('/issues/1')) return false;
      app.parent.closed = 'completed';
      return true;
    };

    app.start();
    await app.ticked();

    expect(app.lines).toContain(
      `info: ${KEY}: the release is no longer open; nothing was reconciled`,
    );
    expect(app.sent.filter((line) => line.includes('/actions/'))).toEqual([]);
    expect(app.ofType('deploy.run')).toEqual([]);
  });

  it('Many open releases', async () => {
    fakeTimers();
    const app = await setup({ broken: 6 });
    app.github.heads['demo-api'] = FIX;
    app.hold(BROKEN_LOAD);
    const loading = () => app.sent.filter((line) => BROKEN_LOAD.test(line)).length;

    app.start();
    await until(() => loading() === 4);
    for (let turn = 0; turn < 200; turn += 1) await settle();
    // Four at once by default: two broken ones and the good one wait for a slot.
    expect(loading()).toBe(4);
    expect(app.sent).not.toContain(`GET /repos/${META}`);

    // Timing out frees their slots.
    await vi.advanceTimersByTimeAsync(TIMEOUT);
    await until(() => loading() === 6 && app.revisions().length === 1);
    await vi.advanceTimersByTimeAsync(TIMEOUT);
    await app.ticked();
    expect(app.errors()).toHaveLength(6);
  });

  it('a release that fails frees its slot', async () => {
    fakeTimers();
    const app = await setup({ broken: 3, concurrency: 1 });
    app.github.heads['demo-api'] = FIX;

    app.start();
    await app.ticked();

    expect(app.errors()).toHaveLength(3);
    expect(app.revisions()).toHaveLength(1);
  });

  it('a release waiting for a slot does not hold up its webhooks', async () => {
    fakeTimers();
    const app = await setup({ broken: 1, concurrency: 1 });
    app.hold(BROKEN_LOAD);
    app.start();
    await until(() => app.sent.some((line) => BROKEN_LOAD.test(line)));
    for (let turn = 0; turn < 200; turn += 1) await settle();

    let ran = false;
    await app.queue.run(KEY, async () => void (ran = true));

    expect(ran).toBe(true);
  });
});
