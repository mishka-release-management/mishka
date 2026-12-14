import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createGitHubClient, GitHubApiError, validateSetup } from '../../src/index.js';
import { healthyRepo, routeFetch } from '../helpers/route-fetch.js';

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../fixtures/config/${name}`, import.meta.url)), 'utf8');

const VALID = fixture('validate/mishka.yml');

const routes = () => ({ ...healthyRepo('acme/api'), ...healthyRepo('acme/web') });

async function validate(github: Record<string, string>, text = VALID) {
  const fake = routeFetch(github);
  let connected = 0;
  const connect = () => {
    connected += 1;
    return createGitHubClient({ auth: { token: async () => 'ghs_REDACTED' }, fetch: fake.fetch });
  };
  const result = await validateSetup(connect, {
    readCentral: async () => ({ text, file: 'mishka.yml' }),
  });
  return { result, sent: fake.sent, connected };
}

describe('validateSetup', () => {
  it('Valid setup: one passing result per repo, and only reads', async () => {
    const { result, sent } = await validate({
      ...routes(),
      'GET /repos/acme/api/contents/.mishka.yml': 'validate/repo-file',
    });

    expect(result).toEqual({
      ok: true,
      warnings: [],
      results: [
        { repo: 'api', ok: true, problems: [] },
        { repo: 'web', ok: true, problems: [] },
      ],
      configErrors: [],
    });
    expect(sent.every((request) => request.startsWith('GET '))).toBe(true);
  });

  it('Broken config: a repo that does not exist is reported once', async () => {
    const { result, sent } = await validate({
      ...routes(),
      'GET /repos/acme/api': 'validate/repo-not-found',
    });

    expect(result.ok).toBe(false);
    expect(result.results[0]?.problems).toEqual([
      'repository acme/api not found or not accessible',
    ]);
    expect(result.results[1]?.ok).toBe(true);
    expect(sent.filter((request) => request.includes('/acme/api'))).toEqual([
      'GET /repos/acme/api',
    ]);
  });

  it('Broken config: a source branch that is missing names the repo and branch', async () => {
    const { result } = await validate({
      ...routes(),
      'GET /repos/acme/web/branches/develop': 'validate/branch-not-found',
    });

    expect(result.ok).toBe(false);
    expect(result.results[1]?.problems).toEqual(['source branch "develop" not found in acme/web']);
  });

  it('reports a missing target branch', async () => {
    const { result } = await validate({
      ...routes(),
      'GET /repos/acme/api/branches/main': 'validate/branch-not-found',
    });

    expect(result.results[0]?.problems).toEqual(['target branch "main" not found in acme/api']);
  });

  it('Broken config: deploy_order naming an unknown repo stops before GitHub', async () => {
    const { result, sent, connected } = await validate({}, fixture('unknown-deploy-repo.yml'));

    expect(result.ok).toBe(false);
    expect(result.results).toEqual([]);
    expect(result.configErrors.map(({ message }) => message).join()).toMatch(
      /is not listed in repos/,
    );
    expect(connected).toBe(0);
    expect(sent).toEqual([]);
  });

  it('Several problems reported together, with those in repo files', async () => {
    const { result } = await validate({
      ...healthyRepo('acme/api'),
      ...healthyRepo('acme/web'),
      'GET /repos/acme/api/branches/main': 'validate/branch-not-found',
      'GET /repos/acme/api/contents/.mishka.yml': 'validate/repo-file-invalid',
      'GET /repos/acme/web': 'validate/repo-not-found',
    });

    expect(result.results[0]?.problems).toEqual([
      'target branch "main" not found in acme/api',
      'Unknown key "hook" (in acme/api@develop:.mishka.yml)',
    ]);
    expect(result.results[1]?.problems).toEqual([
      'repository acme/web not found or not accessible',
    ]);
    expect(result.configErrors).toEqual([]);
  });

  it('passes on the loader warnings', async () => {
    const central = VALID.replace(
      'repo: acme/api\n',
      'repo: acme/api\n    deploy: { workflow: central.yml }\n',
    );

    const { result } = await validate(
      { ...routes(), 'GET /repos/acme/api/contents/.mishka.yml': 'validate/repo-file-deploy' },
      central,
    );

    expect(result.ok).toBe(true);
    expect(result.warnings).toMatchObject([{ repo: 'api', key: 'deploy.workflow' }]);
  });

  it('Owners missing', async () => {
    const without = VALID.replace("release:\n  owners: ['@octocat']\n", '');

    const { result } = await validate(routes(), without);

    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([
      {
        key: 'release.owners',
        file: 'mishka.yml',
        message:
          '"release.owners" is not set in mishka.yml: only the Mishka bot\'s events will be trusted',
      },
    ]);
  });

  it('still warns about missing or empty owners when a repo file is invalid', async () => {
    const empty = VALID.replace("owners: ['@octocat']", 'owners: []');

    const { result } = await validate(
      { ...routes(), 'GET /repos/acme/api/contents/.mishka.yml': 'validate/repo-file-invalid' },
      empty,
    );

    expect(result.ok).toBe(false);
    expect(result.warnings).toMatchObject([{ key: 'release.owners' }]);
  });

  it.each(['@acme/release-managers', 'mishka[bot]', '@', ''])(
    'refuses %o as an owner',
    async (owner) => {
      const bad = VALID.replace("'@octocat'", `'${owner}'`);

      const { result } = await validate(routes(), bad);

      expect(result.ok).toBe(false);
      expect(result.configErrors[0]?.message).toContain('Must be a GitHub login');
    },
  );

  it.each([
    ['a 401', 'GET /repos/acme/api', 'validate/unauthorized'],
    ['a 5xx on a branch', 'GET /repos/acme/web/branches/main', 'validate/server-error'],
    ['a 401 on a repo file', 'GET /repos/acme/web/contents/.mishka.yml', 'validate/unauthorized'],
  ])('throws on %s, which says nothing about the config', async (_case, request, name) => {
    await expect(validate({ ...routes(), [request]: name })).rejects.toThrow(GitHubApiError);
  });
});
