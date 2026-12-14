import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  createMetaRepoIndex,
  releasesForRepo,
  serializeManifest,
  type MetaRepoIndexOptions,
} from '../../src/index.js';
import { captureLogger } from '../helpers/capture-logger.js';
import { fakeInstallation, type Failure, type FakeRepo } from '../helpers/fake-installation.js';

const TOKEN = 'ghs_REDACTED';

const lists = (...repos: string[]) => `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: prod
repos:
${repos.map((repo, i) => `  - { name: r${i}, repo: ${repo}, source: develop, target: main }`).join('\n')}
deploy_order: [${repos.map((_, i) => `r${i}`).join(', ')}]
`;

const meta = (...services: string[]): FakeRepo => ({ central: lists(...services) });

const release = (number: number, version = '1.0.0') => ({
  number,
  title: `Release ${version}`,
  body: serializeManifest({
    v: 1,
    rev: 1,
    env: 'prod',
    repos: { r0: { sha: 'a'.repeat(40), status: 'changed' } },
  }),
});

async function setup(repos: Record<string, FakeRepo>, options: MetaRepoIndexOptions = {}) {
  // A copy, so a test that changes a repo does not change the next test's.
  const github = fakeInstallation(structuredClone(repos));
  const client = await createGitHubClient({
    auth: { token: async () => TOKEN },
    fetch: github.fetch,
    throttle: false,
  });
  const { logger, lines } = captureLogger();
  const clock = { now: 0 };
  const index = createMetaRepoIndex(client, { logger, now: () => clock.now, ...options });
  const names = async () => (await index.metaRepos()).map(({ repo }) => repo);
  return { github, client, index, logger, lines, clock, names };
}

const TRAINS = {
  'acme/payments-releases': meta('acme/api'),
  'acme/lending-releases': meta('acme/api'),
  'acme/api': {},
};

describe('Meta repo discovery', () => {
  it('App finds meta repos by file', async () => {
    const { names, lines } = await setup(TRAINS);

    expect(await names()).toEqual(['acme/payments-releases', 'acme/lending-releases']);
    // A repo without the file is nothing to report.
    expect(lines).toEqual([]);
  });

  it('Any name works', async () => {
    const { index } = await setup({
      'acme/team-x-ship-train': meta('acme/api'),
      'acme/api': {},
    });

    expect(await index.metaRepos()).toMatchObject([
      { repo: 'acme/team-x-ship-train', config: { repos: [{ repo: 'acme/api' }] } },
    ]);
  });

  it('Service repo in two release trains', async () => {
    const { client, index, github } = await setup({
      'acme/payments-releases': { ...meta('acme/api'), issues: [release(4, '1.4.0')] },
      'acme/lending-releases': { ...meta('ACME/Api'), issues: [release(9, '2.0.0')] },
      'acme/search-releases': { ...meta('acme/search'), issues: [release(1)] },
      'acme/api': {},
      'acme/search': {},
    });

    const releases = await releasesForRepo(client, index, 'Acme/API');

    expect(releases).toMatchObject([
      { metaRepo: 'acme/payments-releases', release: { version: '1.4.0', issue: { number: 4 } } },
      { metaRepo: 'acme/lending-releases', release: { version: '2.0.0', issue: { number: 9 } } },
    ]);
    expect(releases[0]!.config.repos[0]!.repo).toBe('acme/api');
    expect(github.sent).not.toContain('GET /repos/acme/search-releases/issues');
  });

  it('Broken config does not hide others', async () => {
    const { names, lines } = await setup({
      ...TRAINS,
      'acme/lending-releases': { central: 'version: 1\nrepos: 3\n' },
    });

    expect(await names()).toEqual(['acme/payments-releases']);
    expect(lines).toEqual([
      { level: 'error', message: expect.stringContaining('acme/lending-releases') as string },
    ]);
  });
});

describe('releases to skip', () => {
  it('skips a meta repo with no open release without a word', async () => {
    const { client, index, logger, lines } = await setup(TRAINS);

    expect(await releasesForRepo(client, index, 'acme/api', { logger })).toEqual([]);
    expect(lines).toEqual([]);
  });

  it.each([
    ['two releases open', { issues: [release(1, '1.0.0'), release(2, '1.1.0')] }, 'More than one'],
    [
      'a damaged manifest',
      { issues: [{ ...release(1), body: '<!-- mishka:manifest {' }] },
      'manifest corrupt',
    ],
    ['issues turned off', { issuesStatus: 410 }, 'acme/lending-releases'],
    ['been removed since it was indexed', { issuesStatus: 404 }, 'acme/lending-releases'],
    ['issues it may not read', { issuesStatus: 403 }, 'acme/lending-releases'],
    ['a legal block', { issuesStatus: 451 }, 'acme/lending-releases'],
  ])('logs and skips a meta repo with %s', async (_, lending, message) => {
    const { client, index, logger, lines } = await setup({
      ...TRAINS,
      'acme/payments-releases': { ...meta('acme/api'), issues: [release(4)] },
      'acme/lending-releases': { ...meta('acme/api'), ...lending },
    });

    const releases = await releasesForRepo(client, index, 'acme/api', { logger });

    expect(releases.map(({ metaRepo }) => metaRepo)).toEqual(['acme/payments-releases']);
    expect(lines).toEqual([
      { level: 'error', message: expect.stringContaining(message) as string },
    ]);
  });

  it('fails rather than drop a release it could not read', async () => {
    const { client, index } = await setup({
      ...TRAINS,
      'acme/lending-releases': { ...meta('acme/api'), issuesStatus: 502 },
    });

    await expect(releasesForRepo(client, index, 'acme/api')).rejects.toMatchObject({
      status: 502,
    });
  });
});

describe('what the index reads', () => {
  it('follows every page of the installation and passes over archived and disabled repos', async () => {
    const filler = Object.fromEntries(
      Array.from({ length: 120 }, (_, i) => [`acme/service-${i}`, {}]),
    );
    const { names, github } = await setup({
      ...filler,
      'acme/old-releases': { ...meta('acme/api'), archived: true },
      'acme/blocked': { ...meta('acme/api'), disabled: true },
      'acme/payments-releases': meta('acme/service-1'),
    });

    expect(await names()).toEqual(['acme/payments-releases']);
    expect(github.sent.filter((line) => line === 'GET /installation/repositories')).toHaveLength(2);
    expect(github.sent.join()).not.toMatch(/old-releases|blocked/);
  });

  it('reads only the root mishka.yml of each repo to build the index', async () => {
    const { names, github } = await setup({ ...TRAINS, 'acme/api': { repoFile: 'version: 9\n' } });

    await names();

    expect(github.sent.filter((line) => line.startsWith('GET /repos/')).sort()).toEqual([
      'GET /repos/acme/api/contents/mishka.yml',
      'GET /repos/acme/lending-releases/contents/mishka.yml',
      'GET /repos/acme/payments-releases/contents/mishka.yml',
    ]);
  });
});

describe('a service repo that cannot be read', () => {
  const repos: Record<string, FakeRepo> = {
    'acme/payments-releases': { ...meta('acme/api'), issues: [release(4)] },
    // The installation cannot see this service repo, so GitHub answers 404 for all of it.
    'acme/lending-releases': { ...meta('acme/api', 'acme/secret'), issues: [release(9)] },
    'acme/search-releases': { ...meta('acme/api', 'acme/search'), issues: [release(2)] },
    'acme/billing-releases': { ...meta('acme/api', 'acme/blocked'), issues: [release(3)] },
    'acme/api': {},
    'acme/search': { repoFile: 'version: 9\n' },
    'acme/blocked': { contentFailure: { status: 403 } },
  };

  it('does not hide its meta repo from the index', async () => {
    const { index, lines } = await setup(repos);

    expect((await index.metaReposListing('acme/api')).map(({ repo }) => repo)).toEqual([
      'acme/payments-releases',
      'acme/lending-releases',
      'acme/search-releases',
      'acme/billing-releases',
    ]);
    // Only acme/blocked's own root file was refused.
    expect(lines.map(({ message }) => message).join()).not.toContain('-releases');
  });

  it('skips and logs only the releases whose full config needs it, without the token', async () => {
    const { client, index, logger, lines } = await setup(repos);

    const releases = await releasesForRepo(client, index, 'acme/api', { logger });

    expect(releases.map(({ metaRepo }) => metaRepo)).toEqual(['acme/payments-releases']);
    const logged = lines.map(({ message }) => message).join('\n');
    expect(logged).toContain('not found in acme/secret, or the repository is not accessible');
    expect(logged).toContain('acme/search@develop:.mishka.yml');
    expect(logged).toContain('Skipped the release of acme/billing-releases');
    expect(logged).not.toContain(TOKEN);
  });

  it('returns the full config, with the service repo file merged in', async () => {
    const { client, index } = await setup({
      'acme/payments-releases': { ...meta('acme/api'), issues: [release(4)] },
      'acme/api': { repoFile: "version: 1\nhooks:\n  migrations: ['db/**']\n" },
    });

    const [found] = await releasesForRepo(client, index, 'acme/api');

    expect(found!.config.repos[0]!.hooks).toEqual({ migrations: ['db/**'] });
  });

  it('fails rather than drop a release when reading it is rate limited', async () => {
    const { client, index, github } = await setup(repos);
    await index.metaRepos();
    github.repos['acme/search']!.contentFailure = {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0' },
    };

    await expect(releasesForRepo(client, index, 'acme/api')).rejects.toMatchObject({
      rateLimit: { kind: 'primary' },
    });
  });
});

const FAILURES: [name: string, failure: Failure, expected: object][] = [
  ['a server error', { status: 502 }, { status: 502 }],
  ['a network error', 'network', { network: true }],
  [
    'a primary rate limit (403)',
    { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
    { rateLimit: { kind: 'primary' } },
  ],
  [
    'a primary rate limit (429)',
    { status: 429, headers: { 'x-ratelimit-remaining': '0' } },
    { rateLimit: { kind: 'primary' } },
  ],
  [
    'a secondary rate limit (403)',
    { status: 403, message: 'You have exceeded a secondary rate limit.' },
    { rateLimit: { kind: 'secondary' } },
  ],
  [
    'a 403 that asks to wait',
    { status: 403, headers: { 'retry-after': '60' } },
    { rateLimit: { kind: 'secondary' } },
  ],
  ['a bare 429', { status: 429 }, { status: 429 }],
];

describe('a failed rebuild', () => {
  it.each(FAILURES)('keeps nothing after %s on one repo', async (_, failure, expected) => {
    const { names, github, lines } = await setup(TRAINS);
    github.repos['acme/lending-releases']!.contentFailure = failure;

    await expect(names()).rejects.toMatchObject(expected);
    expect(lines).toEqual([]);

    delete github.repos['acme/lending-releases']!.contentFailure;
    expect(await names()).toEqual(['acme/payments-releases', 'acme/lending-releases']);
  });

  it.each<[string, Failure]>([
    ['403', { status: 403 }],
    ['network error', 'network'],
  ])('keeps nothing when the repository list answers with a %s', async (_, failure) => {
    const { names, github } = await setup(TRAINS);
    github.listing.failure = failure;

    await expect(names()).rejects.toThrow();

    github.listing.failure = undefined;
    expect(await names()).toHaveLength(2);
  });

  it.each([403, 451])('is not caused by one repo answering %i', async (status) => {
    const { names, github, lines } = await setup(TRAINS);
    github.repos['acme/lending-releases']!.contentFailure = { status };

    expect(await names()).toEqual(['acme/payments-releases']);
    expect(lines).toEqual([
      { level: 'error', message: expect.stringContaining('acme/lending-releases') as string },
    ]);
  });
});

describe('the cache', () => {
  const listings = (sent: string[]) =>
    sent.filter((line) => line === 'GET /installation/repositories').length;

  it('rebuilds after ten minutes', async () => {
    const { names, clock, github } = await setup(TRAINS);

    await names();
    clock.now = 10 * 60 * 1000 - 1;
    await names();
    expect(listings(github.sent)).toBe(1);

    github.repos['acme/lending-releases'] = {};
    clock.now += 1;
    expect(await names()).toEqual(['acme/payments-releases']);
    expect(listings(github.sent)).toBe(2);
  });

  it('rebuilds after invalidate', async () => {
    const { names, index, github } = await setup(TRAINS);
    await names();

    github.repos['acme/api'] = meta('acme/api');
    index.invalidate();

    expect(await names()).toContain('acme/api');
  });

  it('does not keep a rebuild that invalidate overtook', async () => {
    const { names, index, github } = await setup(TRAINS);

    const before = names();
    index.invalidate();
    const after = names();
    await Promise.all([before, after]);
    await names();

    expect(listings(github.sent)).toBe(2);
  });

  it('shares one rebuild between concurrent callers', async () => {
    const { index, github } = await setup(TRAINS);

    await Promise.all([index.metaRepos(), index.metaReposListing('acme/api'), index.metaRepos()]);

    expect(listings(github.sent)).toBe(1);
  });
});
