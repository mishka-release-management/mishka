import { describe, expect, it } from 'vitest';
import { parseCentralConfig } from '../../src/config/parse.js';
import { createGitHubClient } from '../../src/github/client.js';
import { checkPermissions, type PermissionReport } from '../../src/github/permissions.js';
import { doctorFetch, writableRepo } from '../helpers/doctor-routes.js';

const META = 'acme/demo-meta';
const config = parseCentralConfig(
  `
version: 1
environments: [{ name: prod }]
repos: [{ name: api, repo: acme/api, source: develop, target: main }]
deploy_order: [api]
`,
  'mishka.yml',
);

const healthy = () => ({ ...writableRepo(META), ...writableRepo('acme/api') });

async function check(routes: Record<string, string> = {}) {
  const fake = doctorFetch({ ...healthy(), ...routes });
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const report = await checkPermissions(client, config, { metaRepo: META });
  return { report, exchanges: fake.exchanges };
}

const failures = ({ repos }: PermissionReport) =>
  repos.flatMap(({ repo, checks }) =>
    checks.filter(({ status }) => status !== 'ok').map((found) => ({ repo, ...found })),
  );

const teamConfig = parseCentralConfig(
  `
version: 1
environments:
  - name: prod
    gates: [{ type: signoff, approvers: ['@acme/release-managers'] }]
repos: [{ name: api, repo: acme/api, source: develop, target: main }]
deploy_order: [api]
`,
  'mishka.yml',
);

describe('checkPermissions for team approvers', () => {
  const MEMBERSHIP = 'GET /orgs/acme/teams/release-managers/memberships/octocat';
  const run = async (routes: Record<string, string>) => {
    const fake = doctorFetch({ ...healthy(), ...routes });
    const client = await createGitHubClient({
      auth: { token: async () => 'ghs_REDACTED' },
      fetch: fake.fetch,
    });
    return checkPermissions(client, teamConfig, { metaRepo: META });
  };

  it('Doctor reports the needed permission', async () => {
    const report = await run({ [MEMBERSHIP]: 'teams/membership-forbidden' });

    expect(report.ok).toBe(false);
    expect(report.teams).toEqual({
      team: '@acme/release-managers',
      check: { permission: 'Members: read', status: 'missing' },
    });
  });

  it.each(['membership-not-found', 'membership-active'])(
    'is satisfied by a read that answers %s',
    async (fixture) => {
      const report = await run({ [MEMBERSHIP]: `teams/${fixture}` });

      expect(report.ok).toBe(true);
      expect(report.teams?.check.status).toBe('ok');
    },
  );

  it('probes nothing when no approver is a team', async () => {
    const { report, exchanges } = await check();
    expect(report.teams).toBeUndefined();
    expect(exchanges.some(({ path }) => path.includes('/orgs/'))).toBe(false);
  });
});

describe('checkPermissions with a fine-grained token', () => {
  it('reports every permission OK when GitHub rejects the write probes as invalid', async () => {
    const { report } = await check();

    expect(report.ok).toBe(true);
    expect(report.token).toEqual({ login: 'octocat' });
    expect(report.repos.map(({ repo, checks }) => [repo, checks.length])).toEqual([
      [META, 2],
      ['acme/api', 4],
    ]);
  });

  it('Doctor makes no changes', async () => {
    const { exchanges } = await check();

    const writes = exchanges.filter(({ method }) => method !== 'GET');
    expect(writes.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([
      'POST /repos/acme/api/git/refs',
      'POST /repos/acme/demo-meta/issues',
    ]);
    for (const { path, body } of writes) {
      expect(body).not.toHaveProperty(path.endsWith('/issues') ? 'title' : 'sha');
    }
    expect(writes.filter(({ status }) => status < 300)).toEqual([]);
  });

  it('reports each permission GitHub refuses with 403', async () => {
    const { report } = await check({
      [`POST /repos/${META}/issues`]: 'doctor/forbidden',
      'GET /repos/acme/api/actions/runs': 'doctor/forbidden',
    });

    expect(report.ok).toBe(false);
    expect(failures(report)).toEqual([
      { repo: META, permission: 'Issues: write', status: 'missing' },
      { repo: 'acme/api', permission: 'Actions: read', status: 'missing' },
    ]);
  });

  it.each([
    [403, 'doctor/forbidden'],
    [404, 'validate/repo-not-found'],
  ])('Service repo without deployments access (%i)', async (_status, fixture) => {
    const { report } = await check({ 'GET /repos/acme/api/deployments': fixture });

    expect(report.ok).toBe(false);
    expect(failures(report)).toEqual([
      { repo: 'acme/api', permission: 'Deployments: read', status: 'missing' },
    ]);
  });

  it('reports unknown with the status for any other answer', async () => {
    const { report } = await check({ [`POST /repos/${META}/issues`]: 'doctor/issues-disabled' });

    expect(report.ok).toBe(false);
    expect(failures(report)).toEqual([
      { repo: META, permission: 'Issues: write', status: 'unknown', httpStatus: 410 },
    ]);
  });

  it('counts an empty repository as readable', async () => {
    const { report } = await check({ [`GET /repos/${META}/contents`]: 'doctor/empty-repo' });

    expect(report.ok).toBe(true);
  });

  it('probes a token that belongs to no user', async () => {
    const { report } = await check({ 'GET /user': 'doctor/user-forbidden' });

    expect(report).toMatchObject({ ok: true, token: {} });
  });

  it('marks a repository the token cannot see as unreachable', async () => {
    const { report } = await check({ 'GET /repos/acme/api': 'validate/repo-not-found' });

    expect(report.ok).toBe(false);
    expect(report.repos[1]).toEqual({ repo: 'acme/api', reachable: false, checks: [] });
  });

  it('throws on bad credentials instead of reporting a permission', async () => {
    await expect(check({ 'GET /user': 'validate/unauthorized' })).rejects.toMatchObject({
      status: 401,
    });
  });

  it('throws on a rate limit instead of reporting a permission', async () => {
    await expect(
      check({ 'GET /repos/acme/api/pulls': 'secondary-rate-limit' }),
    ).rejects.toMatchObject({ rateLimit: { kind: 'secondary' } });
  });
});

describe('checkPermissions with a classic token', () => {
  it('passes on the repo scope without sending any probe', async () => {
    const { report, exchanges } = await check({ 'GET /user': 'doctor/user-classic-repo' });

    expect(report.ok).toBe(true);
    expect(report.token.scopes).toEqual(['gist', 'read:org', 'repo']);
    expect(exchanges.map(({ method, path }) => `${method} ${path}`).sort()).toEqual([
      'GET /repos/acme/api',
      'GET /repos/acme/demo-meta',
      'GET /user',
    ]);
  });

  it('reports everything missing on private repos without the repo scope', async () => {
    const { report } = await check({ 'GET /user': 'doctor/user-classic-no-repo' });

    expect(failures(report)).toHaveLength(6);
  });

  it('accepts public_repo for public repos only', async () => {
    const { report } = await check({
      'GET /user': 'doctor/user-classic-public-repo',
      'GET /repos/acme/api': 'doctor/repo-public',
    });

    expect(failures(report).map(({ repo }) => repo)).toEqual([META, META]);
  });

  it('reports write permissions missing when the role cannot push', async () => {
    const { report } = await check({
      'GET /user': 'doctor/user-classic-repo',
      'GET /repos/acme/api': 'doctor/repo-reader',
    });

    expect(failures(report)).toEqual([
      { repo: 'acme/api', permission: 'Contents: write', status: 'missing' },
    ]);
  });
});
