/**
 * `mishka-app` as it starts: `main.ts` is imported with an environment and serves a signed push.
 * GitHub is a fake behind the global `fetch`. No network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSection } from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, META_SHA } from '../../core/test/helpers/fake-github.js';
import { openedRelease } from '../../core/test/helpers/releases.js';
import { SECRET, sign, stopServer } from './helpers.js';
import { tarball } from './tar-fixture.js';

/** The servers that `main.ts` made, which it keeps to itself. */
const servers = vi.hoisted((): Server[] => []);
vi.mock('../src/server.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/server.js')>();
  return {
    ...real,
    createServer: (...args: Parameters<typeof real.createServer>) => {
      const server = real.createServer(...args);
      servers.push(server);
      return server;
    },
  };
});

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
  - { id: flags, type: command, run: sh ./flags.sh, label: Feature flags, repos: [api] }
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const folders: string[] = [];

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;
/** The signal listeners there were before any `main.ts` added its own. */
const listening = SIGNALS.map((signal) => process.listeners(signal));

afterEach(async () => {
  SIGNALS.forEach((signal, i) => {
    for (const listener of process.listeners(signal)) {
      if (!listening[i]!.includes(listener)) process.off(signal, listener);
    }
  });
  await Promise.all(servers.splice(0).map(stopServer));
  concurrencies.length = 0;
  drainSeconds.length = 0;
  await Promise.all(folders.splice(0).map((path) => rm(path, { recursive: true, force: true })));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  process.removeAllListeners('unhandledRejection');
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The drain time that `main.ts` gave the shutdown, each time it installed it. */
const drainSeconds = vi.hoisted((): number[] => []);
vi.mock('../src/shutdown.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/shutdown.js')>();
  return {
    ...real,
    installShutdown: (...args: Parameters<typeof real.installShutdown>) => {
      drainSeconds.push(args[0].seconds);
      return real.installShutdown(...args);
    },
  };
});

/** The concurrency that `main.ts` gave the reconcile, each time it started one. */
const concurrencies = vi.hoisted((): (number | undefined)[] => []);
vi.mock('../src/reconcile.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/reconcile.js')>();
  return {
    ...real,
    startReconcile: (...args: Parameters<typeof real.startReconcile>) => {
      concurrencies.push(args[0].concurrency);
      return real.startReconcile(...args);
    },
  };
});

/** Starts `main.ts` with these variables over three usable secrets and an ephemeral port. */
async function startWith(variables: Record<string, string | undefined> = {}) {
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.github.com') return real(input, init);
    return Object.defineProperty(json(200, []), 'url', { value: String(input) });
  });
  const env = {
    MISHKA_APP_ID: '1',
    MISHKA_PRIVATE_KEY: privateKey,
    MISHKA_WEBHOOK_SECRET: SECRET,
    PORT: '0',
    ...variables,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  for (const level of ['debug', 'info', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules();
  await import('../src/main.js');
  return { error };
}

describe('App packaging', () => {
  it('Start with three secrets', async () => {
    const { error } = await startWith();

    await vi.waitFor(() => expect(servers[0]?.listening).toBe(true));
    const { port } = servers[0]!.address() as AddressInfo;
    expect((await fetch(`http://127.0.0.1:${port}/healthz`)).status).toBe(200);
    expect(error).not.toHaveBeenCalled();
  }, 10_000);

  it.each(['MISHKA_APP_ID', 'MISHKA_PRIVATE_KEY', 'MISHKA_WEBHOOK_SECRET'])(
    'Missing secret: exits 1 naming %s',
    async (name) => {
      const { error } = await startWith({ [name]: undefined });

      await vi.waitFor(() => expect(error).toHaveBeenCalledWith(`Set ${name}.`));
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      expect(servers.some((server) => server.listening)).toBe(false);
    },
  );

  it.each([
    ['MISHKA_SHUTDOWN_SECONDS', '0', 'from 1 to 2147483'],
    ['MISHKA_SHUTDOWN_SECONDS', '2.5', 'from 1 to 2147483'],
    ['MISHKA_SHUTDOWN_SECONDS', '2147484', 'from 1 to 2147483'],
    ['MISHKA_MAX_CLIENT_REQUESTS', '0', 'of at least 1'],
    ['MISHKA_MAX_CLIENT_REQUESTS', 'many', 'of at least 1'],
  ])('fails at startup when %s is "%s"', async (name, value, range) => {
    const { error } = await startWith({ [name]: value });

    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(`${name} is not a whole number ${range}.`),
    );
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    expect(servers).toEqual([]);
  });

  it.each([
    ['unset', undefined, 8],
    ['set', '25', 25],
  ])(
    'gives the shutdown its time when MISHKA_SHUTDOWN_SECONDS is %s',
    async (_, value, seconds) => {
      await startWith({ MISHKA_SHUTDOWN_SECONDS: value });

      await vi.waitFor(() => expect(drainSeconds).toEqual([seconds]));
    },
  );

  it('starts with the key in quotes, as `docker run --env-file` passes it', async () => {
    const quoted = `"${privateKey.replaceAll('\n', '\\n')}"`;
    const { error } = await startWith({ MISHKA_PRIVATE_KEY: quoted });

    await vi.waitFor(() => expect(servers[0]?.listening).toBe(true));
    expect(error).not.toHaveBeenCalled();
  });

  it('listens for SIGTERM and SIGINT', async () => {
    await startWith();

    await vi.waitFor(() => expect(servers[0]?.listening).toBe(true));
    SIGNALS.forEach((signal, i) =>
      expect(process.listenerCount(signal)).toBe(listening[i]!.length + 1),
    );
  });
});

/**
 * Starts `main.ts` with `MISHKA_APP_HOOKS` as given, pushes a fix to the open release and
 * waits for its Prechecks section. Says what that holds and whether the snapshot was asked for.
 */
async function pushThroughMain(hooks: string | undefined) {
  const scratch = await mkdtemp(join(tmpdir(), 'mishka-main-'));
  folders.push(scratch);
  const opened = await openedRelease(OPENING);
  const { github } = opened;
  github.writer.login = 'mishka[bot]';
  github.heads['demo-api'] = '1'.repeat(40);

  const snapshot = tarball({
    'flags.sh': `echo '{"status":"pass","summary":"run on the server"}'`,
  });
  let downloads = 0;
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.github.com') return real(input, init);
    const path = decodeURIComponent(url.pathname);
    let response: Response | undefined;
    if (path === '/app/installations/7001/access_tokens') {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (path === '/app/installations') {
      // None, so that the reconcile at startup leaves the push to do the work.
      response = json(200, []);
    } else if (path === '/installation/repositories') {
      const names = [META, 'acme/demo-api'];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path === `/repos/${META}/contents/mishka.yml`) {
      const content = Buffer.from(CENTRAL).toString('base64');
      response = json(200, { type: 'file', encoding: 'base64', content });
    } else if (path === `/repos/${META}/tarball/${META_SHA}`) {
      downloads += 1;
      response = new Response(new Uint8Array(snapshot), {
        headers: { 'content-type': 'application/x-gzip' },
      });
    }
    if (!response) return github.fetch(input, init);
    return Object.defineProperty(response, 'url', { value: String(input) });
  });

  vi.stubEnv('MISHKA_APP_ID', '1');
  vi.stubEnv('MISHKA_PRIVATE_KEY', privateKey);
  vi.stubEnv('MISHKA_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('MISHKA_APP_HOOKS', hooks);
  vi.stubEnv('PORT', '0');
  for (const level of ['debug', 'info', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation(() => {});
  }
  vi.resetModules();
  await import('../src/main.js');
  await vi.waitFor(() => expect(servers[0]?.listening).toBe(true));
  const [server] = servers;
  if (!server!.address()) await once(server!, 'listening');
  const { port } = server!.address() as AddressInfo;

  const body = JSON.stringify({
    ref: 'refs/heads/develop',
    installation: { id: 7001 },
    repository: { full_name: 'acme/demo-api', default_branch: 'develop' },
    commits: [],
  });
  const { status } = await fetch(`http://127.0.0.1:${port}/webhooks`, {
    method: 'POST',
    headers: {
      'x-github-delivery': 'one',
      'x-github-event': 'push',
      'x-hub-signature-256': sign(body),
    },
    body,
  });
  expect(status).toBe(202);

  const prechecks = () => readSection(github.issues[1]!.body, 'precheck:api') ?? '';
  // The App paces its writes, as it does against GitHub.
  await vi.waitFor(() => expect(prechecks()).toContain('Feature flags'), {
    timeout: 30_000,
    interval: 100,
  });
  return { prechecks: prechecks(), downloads };
}

describe('Hooks are off by default', () => {
  it.each([
    ['unset', undefined],
    ['empty', ''],
  ])(
    'makes a manual item, and fetches nothing, when MISHKA_APP_HOOKS is %s',
    async (_, value) => {
      const { prechecks, downloads } = await pushThroughMain(value);

      expect(prechecks).toMatch(
        /- \[ \] .*Feature flags.*Run "Feature flags" locally: the App does not run hooks here/,
      );
      expect(downloads).toBe(0);
    },
    60_000,
  );

  it('runs the hook only when MISHKA_APP_HOOKS is "on"', async () => {
    const { prechecks, downloads } = await pushThroughMain('on');

    expect(prechecks).toContain('run on the server');
    expect(downloads).toBe(1);
  }, 60_000);
});

/** Starts `main.ts` with `MISHKA_RECONCILE_MINUTES` as given, against a GitHub with nothing. */
async function startWithInterval(minutes: string | undefined, concurrency?: string) {
  const real = globalThis.fetch;
  let listed = 0;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.github.com') return real(input, init);
    if (url.pathname === '/app/installations') listed += 1;
    return Object.defineProperty(json(200, []), 'url', { value: String(input) });
  });
  vi.stubEnv('MISHKA_APP_ID', '1');
  vi.stubEnv('MISHKA_PRIVATE_KEY', privateKey);
  vi.stubEnv('MISHKA_WEBHOOK_SECRET', SECRET);
  vi.stubEnv('MISHKA_RECONCILE_MINUTES', minutes);
  vi.stubEnv('MISHKA_RECONCILE_CONCURRENCY', concurrency);
  vi.stubEnv('PORT', '0');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const timers = vi.spyOn(globalThis, 'setTimeout');
  vi.resetModules();
  await import('../src/main.js');
  return {
    error,
    listed: () => listed,
    /** Whether a timer of that many minutes was set, as the reconcile does after a tick. */
    waits: (of: number) => timers.mock.calls.some(([, ms]) => ms === of * 60_000),
  };
}

describe('MISHKA_RECONCILE_MINUTES', () => {
  it.each([
    ['unset', undefined, 60],
    ['empty', '', 60],
    ['set', '5', 5],
    ['the longest a timer holds', '35791', 35_791],
  ])('reconciles at startup, then after the interval, when %s', async (_, value, minutes) => {
    const main = await startWithInterval(value);

    await vi.waitFor(() => expect(main.waits(minutes)).toBe(true));
    expect(main.listed()).toBe(1);
    expect(servers[0]?.listening).toBe(true);
    expect(main.error).not.toHaveBeenCalled();
  });

  it.each(['0', '-5', '1.5', '60m', 'hourly', '1e3', '35792'])(
    'fails at startup on "%s"',
    async (value) => {
      const main = await startWithInterval(value);

      await vi.waitFor(() =>
        expect(main.error).toHaveBeenCalledWith(
          'MISHKA_RECONCILE_MINUTES is not a whole number from 1 to 35791.',
        ),
      );
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      expect(servers).toEqual([]);
      expect(main.listed()).toBe(0);
    },
  );
});

describe('MISHKA_RECONCILE_CONCURRENCY', () => {
  it.each([
    ['unset', undefined, 4],
    ['empty', '', 4],
    ['set', '9', 9],
  ])('is what the reconcile is given when %s', async (_, value, concurrency) => {
    const main = await startWithInterval(undefined, value);

    await vi.waitFor(() => expect(main.waits(60)).toBe(true));
    expect(concurrencies).toEqual([concurrency]);
    expect(main.error).not.toHaveBeenCalled();
  });

  it.each(['0', '-1', '2.5', 'four', '1e3', '9'.repeat(20)])(
    'fails at startup on "%s"',
    async (value) => {
      const main = await startWithInterval(undefined, value);

      await vi.waitFor(() =>
        expect(main.error).toHaveBeenCalledWith(
          'MISHKA_RECONCILE_CONCURRENCY is not a whole number of at least 1.',
        ),
      );
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;
      expect(servers).toEqual([]);
      expect(concurrencies).toEqual([]);
    },
  );
});
