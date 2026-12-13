import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGitHubClient, selfManagedTokenAuth, type Logger } from '@mishka/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  it('Healthy setup', async () => {
    const result = await mishkaDoctor();

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout.match(/^✓ .*: OK$/gm)).toHaveLength(8);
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
