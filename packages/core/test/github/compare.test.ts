import { describe, expect, it } from 'vitest';
import { compareRefs, createGitHubClient, GitHubApiError } from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REPO = 'acme/api';
const API = `https://api.github.com/repos/${REPO}`;
const COMPARE = `${API}/compare/main...develop?per_page=100`;
const REFS = { repo: REPO, base: 'main', head: 'develop' };

const auth = { token: async () => 'ghs_REDACTED' };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: fake.fetch });
  const calls = () => fake.requests.map(({ method, url }) => `${method} ${url}`);
  return { client, calls };
}

interface Commit {
  sha: string;
  commit: { message: string; tree: { sha: string } };
  parents: { sha: string }[];
}

interface Compared {
  merge_base_commit: Commit;
  base_commit: Commit;
  commits: Commit[];
  files: { filename: string }[];
}

interface Tree {
  tree: { path: string; type: string; mode: string; sha: string }[];
}

const bodyOf = <T>(name: string) => loadFixture(name).body as T;

/** A recorded response with some of its body's fields replaced. */
function changed(name: string, fields: object): Fixture {
  const fixture = loadFixture(name);
  return { ...fixture, body: { ...(fixture.body as object), ...fields } };
}

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}/${String(i + 1).padStart(3, '0')}.ts`);

describe('Compare branches', () => {
  it('Source ahead of target', async () => {
    const { client, calls } = await clientFor('compare/source-ahead');
    const { commits, merge_base_commit } = bodyOf<Compared>('compare/source-ahead');

    const result = await compareRefs(client, REFS);

    expect(result).toEqual({
      aheadBy: 3,
      behindBy: 0,
      mergeBase: merge_base_commit.sha,
      commits: [
        { sha: commits[0]?.sha, message: 'Add invoices table', author: 'octocat' },
        {
          sha: commits[1]?.sha,
          message: 'Read INVOICE_URL\n\nNeeded by the billing page.',
          author: null,
        },
        { sha: commits[2]?.sha, message: 'Drop the old client', author: 'hubot' },
      ],
      files: [
        { path: 'db/migrations/004_invoices.sql', status: 'added' },
        { path: '.env.example', status: 'modified' },
        { path: 'src/old-client.ts', status: 'removed' },
        { path: 'src/billing.ts', status: 'renamed', previousPath: 'src/payments.ts' },
      ],
    });
    expect(calls()).toEqual([`GET ${COMPARE}&page=1`]);
  });

  it('More than 300 changed files', async () => {
    const { client, calls } = await clientFor(
      'compare/large-page-1',
      'compare/tree-merge-base',
      'compare/tree-head',
    );
    const first = bodyOf<Compared>('compare/large-page-1');

    const { files } = await compareRefs(client, REFS);

    const paths = (status: string) =>
      files.filter((file) => file.status === status).map((file) => file.path);
    expect(first.files).toHaveLength(300);
    expect(files).toHaveLength(450);
    expect(paths('added')).toEqual(numbered('src/added', 30));
    expect(paths('modified')).toEqual(numbered('src/edited', 400));
    expect(paths('removed')).toEqual(numbered('src/removed', 20));
    // The merge base's tree and the head's, not the target's tip.
    expect(first.base_commit.sha).not.toBe(first.merge_base_commit.sha);
    expect(calls()).toEqual([
      `GET ${COMPARE}&page=1`,
      `GET ${API}/git/trees/${first.merge_base_commit.commit.tree.sha}?recursive=1`,
      `GET ${API}/git/trees/${first.commits.at(-1)?.commit.tree.sha}?recursive=1`,
    ]);
  });

  it('More than 300 changed files: the head is found whatever order commits come in', async () => {
    const { commits } = bodyOf<Compared>('compare/large-page-1');
    const { client, calls } = await clientFor(
      changed('compare/large-page-1', { commits: [...commits].reverse() }),
      'compare/tree-merge-base',
      'compare/tree-head',
    );

    await compareRefs(client, REFS);

    expect(calls().at(-1)).toBe(`GET ${API}/git/trees/${commits[2]?.commit.tree.sha}?recursive=1`);
  });

  it('More than 300 changed files: a mode change and a submodule bump count', async () => {
    const entry = (path: string, type: string, mode: string, sha: string) => ({
      path,
      type,
      mode,
      sha,
    });
    const { client } = await clientFor(
      'compare/large-page-1',
      changed('compare/tree-merge-base', {
        tree: [
          entry('run.sh', 'blob', '100644', 'a'),
          entry('vendor/lib', 'commit', '160000', 'b'),
        ],
      }),
      changed('compare/tree-head', {
        tree: [
          entry('run.sh', 'blob', '100755', 'a'),
          entry('vendor/lib', 'commit', '160000', 'c'),
        ],
      } satisfies Tree),
    );

    const { files } = await compareRefs(client, REFS);

    expect(files).toEqual([
      { path: 'run.sh', status: 'modified' },
      { path: 'vendor/lib', status: 'modified' },
    ]);
  });

  it('More than 300 changed files: a truncated tree fails the call', async () => {
    const { client } = await clientFor(
      'compare/large-page-1',
      changed('compare/tree-merge-base', { truncated: true }),
    );

    const call = compareRefs(client, REFS);

    await expect(call).rejects.toBeInstanceOf(GitHubApiError);
    await expect(call).rejects.toThrow(/acme\/api.*truncated/);
  });

  it('More than 300 changed files: no file list and no tree read when files are not asked for', async () => {
    const { client, calls } = await clientFor('compare/large-page-1');

    const result = await compareRefs(client, REFS, { files: false });

    expect(result.files).toEqual([]);
    expect(result.commits).toHaveLength(bodyOf<Compared>('compare/large-page-1').commits.length);
    expect(calls()).toEqual([`GET ${COMPARE}&page=1`]);
  });

  it('More than 250 commits ahead', async () => {
    const recorded = bodyOf<Compared>('compare/source-ahead');
    const [template] = recorded.commits;
    const shas = Array.from({ length: 320 }, (_, i) => `sha-${i + 1}`);
    const page = (from: number, to: number) =>
      changed('compare/source-ahead', {
        ahead_by: 320,
        total_commits: 320,
        commits: shas.slice(from, to).map((sha) => ({ ...template, sha })),
        // Only the first page of a comparison lists files.
        ...(from === 0 ? {} : { files: [] }),
      });
    const { client, calls } = await clientFor(
      page(0, 100),
      page(100, 200),
      page(200, 300),
      page(300, 320),
    );

    const result = await compareRefs(client, REFS);

    expect(result.aheadBy).toBe(320);
    expect(result.commits.map(({ sha }) => sha)).toEqual(shas);
    expect(result.files).toHaveLength(recorded.files.length);
    expect(calls()).toEqual([1, 2, 3, 4].map((number) => `GET ${COMPARE}&page=${number}`));
  });

  it('More than 250 commits ahead: a list that stops short fails the call', async () => {
    const { client } = await clientFor(
      changed('compare/source-ahead', { ahead_by: 320 }),
      changed('compare/source-ahead', { commits: [] }),
    );

    await expect(compareRefs(client, REFS)).rejects.toThrow('only 3 of the 320 commits');
  });

  it('More than 250 commits ahead: a commit pushed between pages is left out', async () => {
    const { commits } = bodyOf<Compared>('compare/source-ahead');
    const { client } = await clientFor(
      changed('compare/source-ahead', { commits: commits.slice(0, 1), ahead_by: 2 }),
      changed('compare/source-ahead', { commits: commits.slice(1) }),
    );

    const result = await compareRefs(client, REFS);

    expect(result.commits.map(({ sha }) => sha)).toEqual(commits.slice(0, 2).map(({ sha }) => sha));
  });

  it('Target has commits the source lacks', async () => {
    const { client, calls } = await clientFor('compare/diverged');
    const { merge_base_commit } = bodyOf<Compared>('compare/diverged');

    const result = await compareRefs(client, REFS);

    expect(result).toMatchObject({ aheadBy: 1, behindBy: 2, mergeBase: merge_base_commit.sha });
    expect(result.files).toEqual([{ path: 'src/health.ts', status: 'added' }]);
    expect(calls()).toEqual([`GET ${COMPARE}&page=1`]);
  });

  it('Unchanged repo', async () => {
    const { client, calls } = await clientFor('compare/identical');

    const result = await compareRefs(client, REFS);

    expect(result).toMatchObject({ aheadBy: 0, behindBy: 0, commits: [], files: [] });
    expect(calls()).toHaveLength(1);
  });

  it('Unknown ref', async () => {
    const { client } = await clientFor('compare/ref-not-found');

    const call = compareRefs(client, { repo: REPO, base: 'main', head: 'release' });

    await expect(call).rejects.toBeInstanceOf(GitHubApiError);
    await expect(call).rejects.toMatchObject({ status: 404, exitCode: 2 });
    await expect(call).rejects.toThrow(/"release" in acme\/api/);
  });
});
