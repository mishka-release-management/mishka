import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGitHubClient, selfManagedTokenAuth, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { healthyRepo, routeFetch } from '../../core/test/helpers/route-fetch.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../core/test/fixtures/config/${name}`, import.meta.url));

const healthy = () => ({ ...healthyRepo('acme/api'), ...healthyRepo('acme/web') });

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-validate-'));
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

const useConfig = (name = 'validate/mishka.yml') =>
  copyFile(fixture(name), join(cwd, 'mishka.yml'));

/** Runs `mishka validate` in the temporary directory. Without `github` there is no token. */
async function mishkaValidate(args: string[] = [], github?: Record<string, string>) {
  let stdout = '';
  let stderr = '';
  const fake = routeFetch(github ?? {});
  const auth = github
    ? { token: async () => 'ghs_REDACTED' }
    : selfManagedTokenAuth({ env: {}, runGh: async () => '' });
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) => createGitHubClient({ auth, logger, fetch: fake.fetch }),
  });
  const code = await run(['validate', ...args], context);
  return { code, stdout, stderr, sent: fake.sent };
}

describe('mishka validate', () => {
  it('Valid setup', async () => {
    await useConfig();

    const result = await mishkaValidate([], healthy());

    expect(result).toMatchObject({ code: 0, stdout: '✓ api: OK\n✓ web: OK\n', stderr: '' });
  });

  it('Broken config: a repo that does not exist', async () => {
    await useConfig();

    const result = await mishkaValidate([], {
      ...healthy(),
      'GET /repos/acme/web': 'validate/repo-not-found',
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('web: repository acme/web not found or not accessible');
  });

  it('Broken config: a source branch that is missing', async () => {
    await useConfig();

    const result = await mishkaValidate([], {
      ...healthy(),
      'GET /repos/acme/api/branches/develop': 'validate/branch-not-found',
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('api: source branch "develop" not found in acme/api');
  });

  it('Broken config: deploy_order naming an unknown repo', async () => {
    await useConfig('unknown-deploy-repo.yml');

    // No token: the file is wrong whatever GitHub would say.
    const result = await mishkaValidate();

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/"billing" is not listed in repos/);
  });

  it('Several problems reported together', async () => {
    await useConfig();

    const result = await mishkaValidate([], {
      ...healthy(),
      'GET /repos/acme/api': 'validate/repo-not-found',
      'GET /repos/acme/web/branches/develop': 'validate/branch-not-found',
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('repository acme/api not found or not accessible');
    expect(result.stderr).toContain('source branch "develop" not found in acme/web');
    expect(result.stderr).toContain('found 2 problems');
    expect(result.stdout).toBe('');
  });

  it('Owners missing', async () => {
    // This fixture has no release.owners.
    await useConfig('owners-missing.yml');

    const result = await mishkaValidate([], healthy());

    expect(result).toMatchObject({ code: 0, stdout: '✓ api: OK\n✓ web: OK\n' });
    expect(result.stderr).toBe(
      'Warning: "release.owners" is not set in ' +
        `${join(cwd, 'mishka.yml')}: only the Mishka bot's events will be trusted\n`,
    );
  });

  it('JSON output', async () => {
    await useConfig();

    const result = await mishkaValidate(['--json'], healthy());

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      ok: true,
      warnings: [],
      results: [
        { repo: 'api', ok: true, problems: [] },
        { repo: 'web', ok: true, problems: [] },
      ],
      configErrors: [],
    });
  });

  it('JSON output for a failing setup keeps the exit code', async () => {
    await writeFile(join(cwd, 'mishka.yml'), 'version: 9\n');

    const result = await mishkaValidate(['--json']);

    expect(result.code).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      ok: false,
      results: [],
      configErrors: [{ issues: [{ path: 'version' }] }],
    });
  });

  it('No config file', async () => {
    const result = await mishkaValidate();

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('mishka init');
  });

  it('exits 2 and says how to authenticate without a token', async () => {
    await useConfig();

    const result = await mishkaValidate();

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('GH_TOKEN');
  });

  it('exits 2 on an auth error from GitHub and writes nothing', async () => {
    await useConfig();
    const before = await readFile(join(cwd, 'mishka.yml'), 'utf8');

    const result = await mishkaValidate([], {
      ...healthy(),
      'GET /repos/acme/api': 'validate/unauthorized',
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('gh auth login');
    expect(result.sent.every((request) => request.startsWith('GET '))).toBe(true);
    expect(await readFile(join(cwd, 'mishka.yml'), 'utf8')).toBe(before);
  });
});
