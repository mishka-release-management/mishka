import { generateKeyPairSync } from 'node:crypto';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGitHubClient, selfManagedTokenAuth, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { complete, installationsFetch } from '../../core/test/helpers/app-installations.js';
import { doctorFetch, writableRepo } from '../../core/test/helpers/doctor-routes.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';

const CONFIG = fileURLToPath(
  new URL('../../core/test/fixtures/config/doctor/mishka.yml', import.meta.url),
);

const healthy = () => ({
  ...writableRepo('acme/demo-meta'),
  ...writableRepo('acme/api'),
  ...writableRepo('acme/worker'),
});

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-doctor-'));
  await copyFile(CONFIG, join(cwd, 'mishka.yml'));
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

interface Setup {
  /** Without routes there is no token. */
  routes?: Record<string, string>;
  metaRepo?: string | undefined;
}

/** Runs `mishka doctor` in the temporary directory. */
async function mishkaDoctor(setup: Setup = { routes: healthy() }, ...flags: string[]) {
  let stdout = '';
  let stderr = '';
  const fake = doctorFetch(setup.routes ?? {});
  const auth = setup.routes
    ? { token: async () => 'ghs_REDACTED' }
    : selfManagedTokenAuth({ env: {}, runGh: async () => '' });
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    originRepo: async () => ('metaRepo' in setup ? setup.metaRepo : 'acme/demo-meta'),
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) => createGitHubClient({ auth, logger, fetch: fake.fetch }),
  });
  const code = await run(['doctor', ...flags], context);
  return { code, stdout, stderr, exchanges: fake.exchanges };
}

describe('mishka doctor', () => {
  it('Doctor reports the needed permission', async () => {
    await writeFile(
      join(cwd, 'mishka.yml'),
      [
        'version: 1',
        'environments:',
        '  - name: prod',
        "    gates: [{ type: signoff, approvers: ['@acme/release-managers'] }]",
        'repos:',
        '  - { name: api, repo: acme/api, source: develop, target: main }',
        'deploy_order: [api]',
        '',
      ].join('\n'),
    );
    const result = await mishkaDoctor({
      routes: {
        ...writableRepo('acme/demo-meta'),
        ...writableRepo('acme/api'),
        'GET /orgs/acme/teams/release-managers/memberships/octocat': 'teams/membership-forbidden',
      },
    });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('Members: read: MISSING');
  });

  it('Healthy setup', async () => {
    const result = await mishkaDoctor();

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout.match(/^✓ .*: OK$/gm)).toHaveLength(10);
    expect(result.stdout).toContain('acme/demo-meta\n✓ Issues: write: OK\n✓ Contents: read: OK\n');
    expect(result.stdout).toContain('belongs to @octocat');
  });

  it('JSON output keeps the report and the exit code', async () => {
    const healthyRun = await mishkaDoctor(undefined, '--json');

    expect(healthyRun).toMatchObject({ code: 0, stderr: '' });
    expect(JSON.parse(healthyRun.stdout)).toMatchObject({ ok: true, token: { login: 'octocat' } });

    const failed = await mishkaDoctor(
      { routes: { ...healthy(), 'POST /repos/acme/demo-meta/issues': 'doctor/forbidden' } },
      '--json',
    );

    expect(failed.code).toBe(1);
    const report = JSON.parse(failed.stdout) as {
      ok: boolean;
      repos: { repo: string; checks: { permission: string; status: string }[] }[];
    };
    expect(report.ok).toBe(false);
    expect(report.repos[0]?.repo).toBe('acme/demo-meta');
    expect(report.repos[0]?.checks).toContainEqual(
      expect.objectContaining({ permission: 'Issues: write', status: 'missing' }),
    );
  }, 20_000);

  it('Missing issue write access', async () => {
    const result = await mishkaDoctor({
      routes: { ...healthy(), 'POST /repos/acme/demo-meta/issues': 'doctor/forbidden' },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Issues: write: MISSING for acme/demo-meta');
  });

  it('Unreachable repo', async () => {
    const result = await mishkaDoctor({
      routes: { ...healthy(), 'GET /repos/acme/worker': 'validate/repo-not-found' },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('acme/worker is unreachable');
  });

  it('Service repo without tag access', async () => {
    const result = await mishkaDoctor({
      routes: { ...healthy(), 'POST /repos/acme/api/git/refs': 'doctor/forbidden' },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Contents: write: MISSING for acme/api');
    expect(result.stderr).not.toContain('acme/worker');
  });

  it('Service repo without deployments access', async () => {
    const result = await mishkaDoctor({
      routes: { ...healthy(), 'GET /repos/acme/api/deployments': 'doctor/forbidden' },
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Deployments: read: MISSING for acme/api');
    expect(result.stderr).not.toContain('acme/worker');
  });

  it('exits 2 and says how to authenticate without a token', async () => {
    const result = await mishkaDoctor({});

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('GH_TOKEN');
  });

  it('exits 1 without asking GitHub when the meta repo cannot be told', async () => {
    const result = await mishkaDoctor({ routes: healthy(), metaRepo: undefined });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('origin');
    expect(result.exchanges).toEqual([]);
  });

  it('exits 1 on an unusable mishka.yml without needing a token', async () => {
    await rm(join(cwd, 'mishka.yml'));

    const result = await mishkaDoctor({});

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('File not found');
  });
});

const APP_CONFIG = `
version: 1
environments:
  - name: prod
repos:
  - { name: api, repo: acme/demo-api, source: develop, target: main }
  - { name: worker, repo: acme/demo-worker, source: develop, target: main }
deploy_order: [api, worker]
`;

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
/** As `mishka app create` writes it: one quoted line. */
const envKey = `"${privateKey.replaceAll('\n', '\\n')}"`;
const ENV_FILE = `MISHKA_APP_ID=12345
MISHKA_WEBHOOK_SECRET=fake-webhook-secret
MISHKA_PRIVATE_KEY=${envKey}
UNRELATED=fake-unrelated-value
`;

const installations = () => ({
  'acme/demo-meta': complete(),
  'acme/demo-api': complete(),
  'acme/demo-worker': complete(),
});

interface AppSetup {
  repos?: Parameters<typeof installationsFetch>[0];
  env?: Record<string, string | undefined>;
  /** The text of `.env`; none is written when undefined. */
  envFile?: string | undefined;
}

/** Runs `mishka doctor --app` against a fake GitHub. */
async function doctorApp(setup: AppSetup = {}, ...flags: string[]) {
  const { repos = installations(), env = {} } = setup;
  await writeFile(join(cwd, 'mishka.yml'), APP_CONFIG);
  const file = 'envFile' in setup ? setup.envFile : ENV_FILE;
  if (file !== undefined) await writeFile(join(cwd, '.env'), file);
  let stdout = '';
  let stderr = '';
  const fake = installationsFetch(repos);
  const context = createContext({
    cwd,
    env,
    prompter: undefined,
    fetch: fake.fetch,
    originRepo: async () => 'acme/demo-meta',
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: () => Promise.reject(new Error('the token client is not for --app')),
  });
  const code = await run(['doctor', '--app', ...flags], context);
  return { code, stdout, stderr, requests: fake.requests };
}

/** The App ID in the JWT of the first request. */
const issuer = (authorization: string) =>
  (JSON.parse(Buffer.from(authorization.split('.')[1]!, 'base64url').toString()) as { iss: string })
    .iss;

/** Nothing of the key, a JWT or `.env` may be printed. */
function expectNoSecrets({ stdout, stderr }: { stdout: string; stderr: string }) {
  expect(stdout + stderr).not.toMatch(
    /PRIVATE KEY|MII[A-Za-z0-9+/]|eyJ|fake-webhook|fake-unrelated/,
  );
}

describe('mishka doctor --app', () => {
  it('passes with the credentials from .env', async () => {
    const result = await doctorApp();

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout.match(/^✓ The App is installed/gm)).toHaveLength(3);
    expect(issuer(result.requests[0]!.authorization)).toBe('12345');
    expectNoSecrets(result);
  });

  it('Doctor in App mode', async () => {
    const repos: Partial<ReturnType<typeof installations>> = installations();
    delete repos['acme/demo-worker'];

    const result = await doctorApp({ repos });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'acme/demo-worker is unreachable by the App: install it on acme/demo-worker',
    );
    expect(result.stderr).not.toContain('acme/demo-api');
    expectNoSecrets(result);
  });

  it('Missing permission', async () => {
    const api = complete();
    delete api.permissions['deployments'];

    const result = await doctorApp({ repos: { ...installations(), 'acme/demo-api': api } });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Permission deployments: write is MISSING for acme/demo-api');
    expect(result.stderr).not.toContain('acme/demo-worker');
    expectNoSecrets(result);
  });

  it('prints the report as JSON and keeps the exit code', async () => {
    const api = complete();
    api.events = [];

    const result = await doctorApp(
      { repos: { ...installations(), 'acme/demo-api': api } },
      '--json',
    );

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      repos: [{ repo: 'acme/demo-meta' }, { repo: 'acme/demo-api' }, { repo: 'acme/demo-worker' }],
    });
    expectNoSecrets(result);
  });

  it('takes each variable from the environment before .env', async () => {
    const result = await doctorApp({ env: { MISHKA_APP_ID: '777', MISHKA_PRIVATE_KEY: '' } });

    expect(result.code).toBe(0);
    expect(issuer(result.requests[0]!.authorization)).toBe('777');
  });

  it('takes a key that the environment holds in quotes', async () => {
    const result = await doctorApp({
      env: { MISHKA_APP_ID: '777', MISHKA_PRIVATE_KEY: envKey },
      envFile: undefined,
    });

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expectNoSecrets(result);
  });

  it('needs no .env when the environment holds both', async () => {
    const result = await doctorApp({
      env: { MISHKA_APP_ID: '777', MISHKA_PRIVATE_KEY: privateKey },
      envFile: undefined,
    });

    expect(result.code).toBe(0);
  });

  it('names what is missing, and asks GitHub nothing', async () => {
    const result = await doctorApp({ envFile: 'MISHKA_WEBHOOK_SECRET=fake-webhook-secret\n' });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('MISHKA_APP_ID and MISHKA_PRIVATE_KEY');
    expect(result.requests).toEqual([]);
    expectNoSecrets(result);
  });

  it('does not quote an unusable App ID or key', async () => {
    const swapped = `MISHKA_APP_ID=${envKey}\nMISHKA_PRIVATE_KEY=12345\n`;
    const badId = await doctorApp({ envFile: swapped });
    const badKey = await doctorApp({ env: { MISHKA_PRIVATE_KEY: 'fake-unrelated-value' } });

    expect(badId.code).toBe(2);
    expect(badId.stderr).toContain('The App ID must be a number');
    expect(badKey.code).toBe(2);
    expectNoSecrets(badId);
    expectNoSecrets(badKey);
  });

  it('exits 2 without the token advice when GitHub refuses the credentials', async () => {
    const result = await doctorApp({ repos: { ...installations(), 'acme/demo-api': 401 } });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("did not accept the App's credentials");
    expect(result.stderr).not.toContain('GH_TOKEN');
    expectNoSecrets(result);
  });
});
