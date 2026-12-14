import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  GitHubApiError,
  listPullsBetween,
  listPullsMergedSince,
} from '../../src/index.js';
import { captureLogger } from '../helpers/capture-logger.js';
import { loadFixture, type Fixture } from '../helpers/fake-fetch.js';
import { recordingFetch } from '../helpers/record-bodies.js';

const REPO = 'acme/api';
const COMPARE_PATH = '/repos/acme/api/compare';
const REFS = { repo: REPO, base: 'rel/1.3.0', head: 'develop', branch: 'develop' };

const auth = { token: async () => 'ghs_REDACTED' };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = recordingFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: fake.fetch });
  return { client, ...fake };
}

interface Compared {
  commits: { sha: string; commit: { message: string } }[];
}

interface PullNode {
  number: number;
  merged: boolean;
  mergedAt: string | null;
  mergeCommit: { oid: string } | null;
  author: { login: string } | null;
  labels: { pageInfo: { hasNextPage: boolean }; nodes: { name: string }[] };
}

interface Looked {
  data: { repository: Record<string, { associatedPullRequests: { nodes: PullNode[] } } | null> };
}

const LAST_PAGE = { hasNextPage: false, endCursor: null };

const bodyOf = <T>(name: string) => loadFixture(name).body as T;

const shasOf = (name: string) => bodyOf<Compared>(name).commits.map(({ sha }) => sha);

/** A recorded response with some of its body's fields replaced. */
function changed(name: string, fields: object): Fixture {
  const fixture = loadFixture(name);
  return { ...fixture, body: { ...(fixture.body as object), ...fields } };
}

/** A lookup answer giving each commit, in order, these pull requests. */
function looked(...commits: PullNode[][]): Fixture {
  const repository = Object.fromEntries(
    commits.map((nodes, i) => [
      `c${i}`,
      { associatedPullRequests: { pageInfo: LAST_PAGE, nodes } },
    ]),
  );
  return changed('pulls/graphql-other-branch', { data: { repository } });
}

/** A page of one commit's pull requests with more to follow. */
function unfinished(endCursor: string, ...nodes: PullNode[]) {
  return { pageInfo: { hasNextPage: true, endCursor }, nodes };
}

/** PR 12 as recorded. */
function recordedPull(): PullNode {
  const { data } = bodyOf<Looked>('pulls/graphql-merged');
  const node = data.repository.c0?.associatedPullRequests.nodes[0];
  if (!node) throw new Error('no recorded pull request');
  return node;
}

describe('PRs between refs', () => {
  it('Merged PRs in range', async () => {
    const { client, sent, bodies } = await clientFor(
      'pulls/compare-merged',
      'pulls/graphql-merged',
    );
    const shas = shasOf('pulls/compare-merged');

    const result = await listPullsBetween(client, REFS);

    const url = (number: number) => `https://github.com/acme/api/pull/${number}`;
    expect(result).toEqual({
      pulls: [
        {
          number: 12,
          title: 'Add invoices table',
          url: url(12),
          author: 'octocat',
          labels: ['feature', 'db'],
          mergeSha: shas[0],
          mergedAt: '2026-12-02T09:00:00Z',
        },
        {
          number: 14,
          title: 'Billing page',
          url: url(14),
          author: 'hubot',
          labels: ['feature'],
          mergeSha: shas[2],
          mergedAt: '2026-12-03T09:00:00Z',
        },
        {
          number: 15,
          title: 'Fix health check',
          url: url(15),
          author: 'octocat',
          labels: [],
          mergeSha: shas[4],
          mergedAt: '2026-12-04T09:00:00Z',
        },
      ],
      unlinkedCommits: [],
    });
    expect(sent()).toEqual([
      expect.stringMatching(new RegExp(`^GET ${COMPARE_PATH}/.+\\.\\.\\.develop$`)),
      'POST /graphql',
    ]);
    const { query, variables } = bodies[1] as { query: string; variables: object };
    expect(variables).toEqual({ owner: 'acme', name: 'api' });
    shas.forEach((sha, i) => expect(query).toContain(`c${i}: object(oid: "${sha}")`));
  });

  it('Commit with no PR', async () => {
    const { client } = await clientFor('pulls/compare-direct-push', 'pulls/graphql-direct-push');

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls.map(({ number }) => number)).toEqual([12]);
    expect(result.unlinkedCommits).toEqual([
      {
        sha: shasOf('pulls/compare-direct-push')[1],
        message: 'Bump timeout\n\nPushed straight to develop.',
        author: null,
      },
    ]);
  });

  it('PR with several commits listed once', async () => {
    const { client } = await clientFor('pulls/compare-merge-commit', 'pulls/graphql-merge-commit');

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls.map(({ number }) => number)).toEqual([14]);
    expect(result.unlinkedCommits).toEqual([]);
  });

  it('PR merged into another branch is ignored', async () => {
    const { client } = await clientFor('pulls/compare-other-branch', 'pulls/graphql-other-branch');

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls).toEqual([]);
    expect(result.unlinkedCommits.map(({ sha }) => sha)).toEqual(
      shasOf('pulls/compare-other-branch'),
    );
  });

  it('PR merged into another branch is ignored: so is a PR that was never merged', async () => {
    const open = { ...recordedPull(), merged: false, mergedAt: null, mergeCommit: null };
    const { client } = await clientFor('pulls/compare-other-branch', looked([open]));

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls).toEqual([]);
    expect(result.unlinkedCommits).toHaveLength(1);
  });

  it('Merged PR beyond the first page of associated PRs', async () => {
    const open = (number: number) => ({
      ...recordedPull(),
      number,
      merged: false,
      mergedAt: null,
      mergeCommit: null,
    });
    const page = (c0: object) =>
      changed('pulls/graphql-other-branch', { data: { repository: { c0 } } });
    const [sha] = shasOf('pulls/compare-other-branch');
    const { client, bodies } = await clientFor(
      'pulls/compare-other-branch',
      page({ associatedPullRequests: unfinished('page-2', open(88), open(116)) }),
      page({ associatedPullRequests: unfinished('page-3', open(117)) }),
      page({ associatedPullRequests: { pageInfo: LAST_PAGE, nodes: [recordedPull()] } }),
    );

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls.map(({ number }) => number)).toEqual([12]);
    expect(result.unlinkedCommits).toEqual([]);
    expect(bodies.slice(2).map((body) => (body as { variables: object }).variables)).toEqual([
      { owner: 'acme', name: 'api', oid: sha, cursor: 'page-2' },
      { owner: 'acme', name: 'api', oid: sha, cursor: 'page-3' },
    ]);
  });

  it('Range with more than 300 changed files', async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({
      filename: `src/${i}.ts`,
      status: 'modified',
    }));
    const { client, sent } = await clientFor(
      changed('pulls/compare-direct-push', { files }),
      'pulls/graphql-direct-push',
    );

    const result = await listPullsBetween(client, REFS);

    expect(result.pulls.map(({ number }) => number)).toEqual([12]);
    expect(sent()).toEqual([expect.stringContaining(COMPARE_PATH), 'POST /graphql']);
  });

  it('Empty range', async () => {
    const { client, sent } = await clientFor('pulls/compare-identical');

    const result = await listPullsBetween(client, REFS);

    expect(result).toEqual({ pulls: [], unlinkedCommits: [] });
    expect(sent()).toHaveLength(1);
  });

  it('Merged PRs in range: 120 commits take 3 queries of at most 50', async () => {
    const [template] = bodyOf<Compared>('pulls/compare-merged').commits;
    const shas = Array.from({ length: 120 }, (_, i) => `sha-${i + 1}`);
    const page = (from: number, to: number) =>
      changed('pulls/compare-merged', {
        ahead_by: 120,
        total_commits: 120,
        commits: shas.slice(from, to).map((sha) => ({ ...template, sha })),
      });
    const batch = (size: number) => looked(...Array.from({ length: size }, () => [recordedPull()]));
    const { client, bodies } = await clientFor(
      page(0, 100),
      page(100, 120),
      batch(50),
      batch(50),
      batch(20),
    );

    const result = await listPullsBetween(client, REFS);

    expect(client.calls.graphql).toBe(3);
    const asked = bodies.slice(2).map((body) => {
      const { query } = body as { query: string };
      return [...query.matchAll(/object\(oid: "([^"]+)"\)/g)].map(([, sha]) => sha);
    });
    expect(asked).toEqual([shas.slice(0, 50), shas.slice(50, 100), shas.slice(100)]);
    expect(result.pulls.map(({ number }) => number)).toEqual([12]);
    expect(result.unlinkedCommits).toEqual([]);
  });

  it('Merged PRs in range: oldest merge first, whatever order the commits come in', async () => {
    const at = (number: number, mergedAt: string) => ({ ...recordedPull(), number, mergedAt });
    const { client } = await clientFor(
      'pulls/compare-direct-push',
      looked([at(20, '2026-12-05T09:00:00Z')], [at(21, '2026-12-02T09:00:00Z')]),
    );

    const { pulls } = await listPullsBetween(client, REFS);

    expect(pulls.map(({ number }) => number)).toEqual([21, 20]);
  });

  it('Merged PRs in range: a deleted author is null and labels past 20 are logged', async () => {
    const node = recordedPull();
    const { client } = await clientFor(
      'pulls/compare-other-branch',
      looked([
        { ...node, author: null, labels: { ...node.labels, pageInfo: { hasNextPage: true } } },
      ]),
    );
    const { logger, lines } = captureLogger();

    const { pulls } = await listPullsBetween(client, REFS, { logger });

    expect(pulls[0]?.author).toBeNull();
    expect(lines).toEqual([
      { level: 'debug', message: 'acme/api#12 has more than 20 labels; only 20 are listed' },
    ]);
  });

  it('Commit with no PR: a commit GitHub cannot find fails the call', async () => {
    const { client } = await clientFor(
      'pulls/compare-other-branch',
      changed('pulls/graphql-other-branch', { data: { repository: { c0: null } } }),
    );

    const call = listPullsBetween(client, REFS);

    await expect(call).rejects.toBeInstanceOf(GitHubApiError);
    await expect(call).rejects.toThrow(/did not find the commit .+ in acme\/api/);
  });
});

describe('PRs merged since a moment', () => {
  const lookup = {
    repo: 'mishka-demo/demo-web',
    branch: 'develop',
    since: new Date('2026-11-13T00:00:00Z'),
  };
  const url = (number: number) => `https://github.com/mishka-demo/demo-web/pull/${number}`;

  it('stops paging at the cutoff', async () => {
    const { client, sent, requests } = await clientFor(
      'pulls/closed-page-1',
      'pulls/closed-page-2',
    );

    const pulls = await listPullsMergedSince(client, lookup);

    // Page 2 reaches past the cutoff, so the page it links to is never asked for.
    expect(sent()).toHaveLength(2);
    expect(requests[0]?.url).toBe(
      'https://api.github.com/repos/mishka-demo/demo-web/pulls?state=closed&base=develop' +
        '&sort=updated&direction=desc&per_page=100',
    );
    // Oldest merge first; unmerged and earlier merges are left out.
    expect(pulls.map(({ number }) => number)).toEqual([30, 31]);
    expect(pulls[0]).toEqual({
      number: 30,
      title: 'Fix login redirect',
      url: url(30),
      author: null,
      labels: Array.from({ length: 20 }, (_, i) => `label-${i}`),
      mergeSha: 'e30'.padEnd(40, '0'),
      mergedAt: '2026-11-20T09:00:00Z',
    });
  });
});
