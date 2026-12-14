import { describe, expect, it } from 'vitest';
import { checkAppInstallations } from '../../src/app/installations.js';
import { createGitHubClient } from '../../src/github/client.js';
import { GitHubApiError, GitHubAuthError } from '../../src/github/errors.js';
import { complete, installationsFetch } from '../helpers/app-installations.js';

const REPOS = ['acme/demo-meta', 'acme/demo-api', 'acme/demo-worker'];

async function check(
  answers: Parameters<typeof installationsFetch>[0],
  repos: readonly string[] = REPOS,
  options: { teams?: boolean } = {},
) {
  const fake = installationsFetch(answers);
  const client = await createGitHubClient({
    auth: { scheme: 'bearer', token: async () => 'eyJ.fake.jwt' },
    fetch: fake.fetch,
    throttle: false,
  });
  return { report: await checkAppInstallations(client, repos, options), requests: fake.requests };
}

const healthy = () => Object.fromEntries(REPOS.map((repo) => [repo, complete()]));

const fine = { installed: true, suspended: false, missingPermissions: [], missingEvents: [] };

describe('checkAppInstallations', () => {
  it('needs the members permission only when a team approves', async () => {
    const older = Object.fromEntries(
      REPOS.map((repo) => {
        const answer = complete();
        delete answer.permissions['members'];
        return [repo, answer];
      }),
    );

    expect((await check(older)).report.ok).toBe(true);
    const { report } = await check(older, REPOS, { teams: true });
    expect(report.ok).toBe(false);
    expect(report.repos[0]?.missingPermissions).toEqual([
      { permission: 'members', needed: 'read' },
    ]);
  });

  it('passes when every repository has everything, and only reads', async () => {
    const { report, requests } = await check(healthy());

    expect(report).toEqual({ ok: true, repos: REPOS.map((repo) => ({ repo, ...fine })) });
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual(
      REPOS.map((repo) => `GET /repos/${repo}/installation`),
    );
    expect(requests[0]!.authorization).toBe('bearer eyJ.fake.jwt');
  });

  it('Doctor in App mode: a repository without the App is not installed', async () => {
    const answers: Record<string, ReturnType<typeof complete>> = healthy();
    delete answers['acme/demo-worker'];

    const { report } = await check(answers);

    expect(report.ok).toBe(false);
    expect(report.repos[2]).toEqual({ ...fine, repo: 'acme/demo-worker', installed: false });
  });

  it('Missing permission: one not accepted, and one accepted at a lower level', async () => {
    const api = complete();
    delete api.permissions['deployments'];
    api.permissions['issues'] = 'read';

    const { report } = await check({ ...healthy(), 'acme/demo-api': api });

    expect(report.ok).toBe(false);
    expect(report.repos[1]?.missingPermissions).toEqual([
      { permission: 'issues', needed: 'write', granted: 'read' },
      { permission: 'deployments', needed: 'write' },
    ]);
  });

  it('accepts a higher level than needed', async () => {
    const api = complete();
    api.permissions['actions'] = 'write';

    expect((await check({ ...healthy(), 'acme/demo-api': api })).report.ok).toBe(true);
  });

  it('reports a missing event and a suspended installation', async () => {
    const api = complete();
    api.events = api.events.filter((event) => event !== 'deployment_protection_rule');
    const worker = { ...complete(), suspended_at: '2026-01-01T00:00:00Z' };

    const { report } = await check({
      ...healthy(),
      'acme/demo-api': api,
      'acme/demo-worker': worker,
    });

    expect(report.ok).toBe(false);
    expect(report.repos[1]?.missingEvents).toEqual(['deployment_protection_rule']);
    expect(report.repos[2]?.suspended).toBe(true);
  });

  it('checks a repository listed twice once, however it is cased', async () => {
    const { report, requests } = await check(healthy(), [...REPOS, 'Acme/Demo-API']);

    expect(report.repos.map(({ repo }) => repo)).toEqual(REPOS);
    expect(requests).toHaveLength(3);
  });

  it('says the credentials are wrong on a 401', async () => {
    const failed = check({ ...healthy(), 'acme/demo-api': 401 });

    await expect(failed).rejects.toThrow(GitHubAuthError);
    await expect(failed).rejects.toThrow('MISHKA_PRIVATE_KEY');
    await expect(failed).rejects.not.toThrow('eyJ');
  });

  it('throws what says nothing about the installation', async () => {
    await expect(check({ ...healthy(), 'acme/demo-api': 500 })).rejects.toThrow(GitHubApiError);
  });
});
