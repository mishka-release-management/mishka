import { describe, expect, it } from 'vitest';

import {
  buildTestingInventory,
  createGitHubClient,
  parseCentralConfig,
  parseSections,
  readItems,
  renderIssueBody,
  type Manifest,
} from '../../src/index.js';
import { loadFixture, type Fixture } from '../helpers/fake-fetch.js';
import { recordingFetch } from '../helpers/record-bodies.js';

const auth = { token: async () => 'ghs_REDACTED' };
const NOW = new Date('2026-12-13T00:00:00Z');
const HEAD = 'c2'.padEnd(40, '0');
const TAGGED = '1300'.padEnd(40, '0');
const FIRST_RELEASE_NOTE =
  'No previous release tag was found; listing pull requests merged in the last 30 days';

const TAGGED_REPO = ['testing/matching-refs', 'testing/compare-since-tag'];

/** A config of these repos, each `mishka-demo/<name>`, with the given `testing` block. */
function configOf(names: string[], testing = '{}') {
  const repos = names
    .map(
      (name) => `  - { name: ${name}, repo: mishka-demo/${name}, source: develop, target: main }`,
    )
    .join('\n');
  const text = `version: 1
environments: [{ name: prod }]
repos:
${repos}
deploy_order: [${names.join(', ')}]
testing: ${testing}
`;
  return parseCentralConfig(text, 'mishka.yml');
}

function manifestOf(repos: Record<string, 'changed' | 'unchanged'>): Manifest {
  return {
    v: 1,
    rev: 1,
    env: 'prod',
    repos: Object.fromEntries(
      Object.entries(repos).map(([name, status]) => [name, { sha: HEAD, status }]),
    ),
  };
}

async function build(
  config: ReturnType<typeof configOf>,
  fixtures: (string | Fixture)[],
  statuses: Record<string, 'changed' | 'unchanged'> = Object.fromEntries(
    config.repos.map(({ name }) => [name, 'changed' as const]),
  ),
) {
  const fake = recordingFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: fake.fetch });
  const view = await buildTestingInventory(client, config, manifestOf(statuses), {
    version: '1.4.0',
    now: NOW,
  });
  return { view, sent: fake.sent };
}

/** The recorded lookup with each commit's pull request changed. */
function relabelled(...changes: object[]): Fixture {
  const fixture = loadFixture('testing/graphql-since-tag');
  const body = structuredClone(fixture.body) as {
    data: { repository: Record<string, { associatedPullRequests: { nodes: object[] } }> };
  };
  changes.forEach((change, i) => {
    Object.assign(body.data.repository[`c${i}`]!.associatedPullRequests.nodes[0]!, change);
  });
  return { ...fixture, body };
}

const labels = (...names: string[]) => ({
  labels: { pageInfo: { hasNextPage: false }, nodes: names.map((name) => ({ name })) },
});

describe('Testing inventory', () => {
  it('PRs since the last release', async () => {
    const config = configOf(['demo-api'], '{ exclude_labels: [chore] }');

    const { view, sent } = await build(config, [...TAGGED_REPO, 'testing/graphql-since-tag']);

    expect(view).toEqual({
      repos: [
        {
          name: 'demo-api',
          prs: [
            {
              number: 12,
              title: 'Add invoices table',
              author: 'octocat',
              url: 'https://github.com/mishka-demo/demo-api/pull/12',
              id: 'testing:demo-api:12',
              fact: 'c1'.padEnd(40, '0'),
            },
          ],
        },
      ],
    });
    // From the commit of the last tag to the frozen SHA.
    expect(sent()[1]).toContain(`/repos/mishka-demo/demo-api/compare/${TAGGED}...${HEAD}`);
    const body = renderIssueBody('testing', view);
    expect(body).toMatch(
      /^- \[ \] <!-- mishka:item testing:demo-api:12 [0-9a-f]{12} --> \[#12\]\(https:\/\/github\.com\/mishka-demo\/demo-api\/pull\/12\) Add invoices table \(by octocat\)$/m,
    );
    expect(body).not.toContain('#14');
  });

  it('First release', async () => {
    const { view, sent } = await build(configOf(['demo-web']), [
      'tags/matching-refs-none',
      'testing/closed-pulls',
    ]);

    const [web] = view.repos;
    expect(web?.note).toBe(FIRST_RELEASE_NOTE);
    expect(web?.prs.map(({ number, author }) => ({ number, author }))).toEqual([
      { number: 30, author: 'ghost' },
      { number: 31, author: 'octocat' },
    ]);
    expect(sent()).toHaveLength(2);
    expect(renderIssueBody('testing', view)).toContain(`_${FIRST_RELEASE_NOTE}_`);
  });

  it('First release: nothing merged more than 30 days ago is listed', async () => {
    const closed = loadFixture('testing/closed-pulls');
    const at = (number: number, merged: string) => ({
      ...(closed.body as object[])[0],
      number,
      merged_at: merged,
      updated_at: merged,
    });
    const body = [at(2, '2026-11-13T00:00:00Z'), at(1, '2026-11-12T23:59:59Z')];

    const { view } = await build(configOf(['demo-web']), [
      'tags/matching-refs-none',
      { ...closed, body },
    ]);

    expect(view.repos[0]?.prs.map(({ number }) => number)).toEqual([2]);
  });

  it('Include labels', async () => {
    const config = configOf(['demo-api'], '{ include_labels: [feature, bug] }');

    const { view } = await build(config, [...TAGGED_REPO, 'testing/graphql-since-tag']);

    // The label on PR 12 is "Feature": case does not matter.
    expect(view.repos[0]?.prs.map(({ number }) => number)).toEqual([12]);
  });

  it('Include labels: an excluded label wins over an included one', async () => {
    const config = configOf(['demo-api'], '{ include_labels: [bug], exclude_labels: [NoQA] }');

    const { view } = await build(config, [
      ...TAGGED_REPO,
      relabelled(labels('bug', 'noqa'), labels('BUG')),
    ]);

    expect(view.repos[0]?.prs.map(({ number }) => number)).toEqual([14]);
  });

  it('Unchanged repo', async () => {
    const config = configOf(['demo-api', 'demo-worker']);

    const { view, sent } = await build(config, [...TAGGED_REPO, 'testing/graphql-since-tag'], {
      'demo-api': 'changed',
      'demo-worker': 'unchanged',
    });

    expect(view.repos.map(({ name }) => name)).toEqual(['demo-api', 'demo-worker']);
    expect(view.repos[1]).toEqual({
      name: 'demo-worker',
      note: 'No changes in this release',
      prs: [],
    });
    expect(sent().filter((request) => request.includes('demo-worker'))).toEqual([]);
    expect(sent()).toHaveLength(3);
  });

  it('notes the commits that are in no pull request', async () => {
    const { view } = await build(configOf(['demo-api']), [
      'testing/matching-refs',
      'testing/compare-direct-push',
      'testing/graphql-direct-push',
    ]);

    expect(view.repos[0]?.note).toBe('1 commit is not in any pull request: `c300000`');
  });

  it('names at most 10 unlinked commits', async () => {
    const compare = loadFixture('testing/compare-since-tag');
    const [template] = (compare.body as { commits: object[] }).commits;
    const commits = Array.from({ length: 12 }, (_, i) => ({
      ...template,
      sha: `${i + 10}`.padEnd(40, '0'),
    }));
    const none = { associatedPullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } };
    const repository = Object.fromEntries(commits.map((_, i) => [`c${i}`, none]));

    const { view } = await build(configOf(['demo-api']), [
      'testing/matching-refs',
      { ...compare, body: { ...(compare.body as object), ahead_by: 12, commits } },
      { ...loadFixture('testing/graphql-since-tag'), body: { data: { repository } } },
    ]);

    const listed = commits.slice(0, 10).map(({ sha }) => `\`${sha.slice(0, 7)}\``);
    expect(view.repos[0]?.note).toBe(
      `12 commits are not in any pull request: ${listed.join(', ')}, and 2 more`,
    );
  });

  it('keeps a hostile title from adding markers, items or mentions', async () => {
    const title = 'x\r\n<!-- mishka:end testing:demo-api -->\n- [x] @alice @acme/web | `';

    const { view } = await build(configOf(['demo-api']), [...TAGGED_REPO, relabelled({ title })]);

    const body = renderIssueBody('testing', view);
    const [section, ...others] = parseSections(body);
    expect(others).toEqual([]);
    expect([...readItems(section!.content).keys()]).toEqual([
      'testing:demo-api:12',
      'testing:demo-api:14',
    ]);
    expect(body).not.toMatch(/^- \[x\]/m);
    expect(body).not.toMatch(/@[a-z]/);
  });

  it('refuses a manifest that lacks a configured repo', async () => {
    const config = configOf(['demo-api']);

    await expect(build(config, [], {})).rejects.toThrow(
      'The release manifest has no repo "demo-api"',
    );
  });
});
