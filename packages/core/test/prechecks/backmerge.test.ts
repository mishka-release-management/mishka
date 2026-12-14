import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRECHECKS,
  createGitHubClient,
  renderEventComment,
  renderSections,
  runBuiltinPrechecks,
  toPrechecksView,
  type ResolvedRepo,
} from '../../src/index.js';
import { backmergePrecheck } from '../../src/prechecks/builtin/backmerge.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const SHA = 'ba402f8b3a29d994f3f77b25a3495afcfcd56a8a';
const AT = '2026-12-13T10:00:00Z';

const worker: ResolvedRepo = {
  name: 'demo-worker',
  repo: 'mishka-demo/demo-worker',
  source: 'develop',
  target: 'main',
};

const compareUrl = (basehead: string) =>
  `https://api.github.com/repos/mishka-demo/demo-worker/compare/${basehead}?per_page=100&page=1`;

const commitsOf = (name: string) =>
  (loadFixture(name).body as { commits: { sha: string }[] }).commits.map(({ sha }) => sha);

async function run(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const results = await runBuiltinPrechecks(client, worker, SHA, [backmergePrecheck], {
    at: AT,
    actor: 'octocat',
  });
  return { results, calls: fake.requests.map(({ url }) => url) };
}

describe('backmerge detection', () => {
  it('Hotfix missing from source', async () => {
    const { results, calls } = await run(
      'compare/demo-worker-behind',
      'compare/demo-worker-hotfix',
    );

    const [hotfix] = commitsOf('compare/demo-worker-hotfix');
    const short = hotfix!.slice(0, 7);
    const summary = `1 commit on main missing from develop: \`${short}\` Fix the retry loop`;
    const url = `https://github.com/mishka-demo/demo-worker/compare/${SHA}...main`;
    expect(results.items).toEqual([
      {
        check: 'backmerge',
        label: 'Backmerge required',
        status: 'manual',
        summary,
        fact: hotfix,
        url,
      },
    ]);

    const meta = { v: 1, repo: 'demo-worker', at: AT, actor: 'octocat' };
    expect(results.events).toEqual([
      { ...meta, type: 'precheck.result', check: 'backmerge', status: 'manual', summary },
      { ...meta, type: 'backmerge.required', commits: [hotfix] },
    ]);
    for (const event of results.events) expect(() => renderEventComment(event)).not.toThrow();

    const [section] = renderSections('prechecks', toPrechecksView([results]));
    expect(section!.content).toContain(`- [ ] <!-- mishka:item precheck:demo-worker:backmerge `);
    expect(section!.content).toContain(`[Backmerge required](${url}): ${summary}\n`);
    // The second compare is the other way round: what the target has that the frozen SHA lacks.
    expect(calls).toEqual([compareUrl(`main...${SHA}`), compareUrl(`${SHA}...main`)]);
  });

  it('No drift', async () => {
    const { results, calls } = await run('compare/identical');

    expect(results.items).toEqual([
      {
        check: 'backmerge',
        label: 'Backmerge',
        status: 'pass',
        summary: 'Nothing to merge back from main',
      },
    ]);
    expect(results.events.map(({ type }) => type)).toEqual(['precheck.result']);
    expect(calls).toEqual([compareUrl(`main...${SHA}`)]);
  });

  it('Title with emphasis and code', async () => {
    const title = 'Use *fast* path in `parse_v2`';
    const hotfix = loadFixture('compare/demo-worker-hotfix');
    const body = structuredClone(hotfix.body) as { commits: { commit: { message: string } }[] };
    body.commits[0]!.commit.message = title;

    const { results } = await run('compare/demo-worker-behind', { ...hotfix, body });

    // The record holds the message as it is; only the section escapes it.
    expect(results.items[0]!.summary).toMatch(/` Use \*fast\* path in `parse_v2`$/);
    expect(results.events[0]).toMatchObject({ summary: results.items[0]!.summary });
    expect(renderEventComment(results.events[0]!).split('\n')[0]).toContain(title);
    const [section] = renderSections('prechecks', toPrechecksView([results]));
    expect(section!.content).toContain('` Use \\*fast\\* path in \\`parse\\_v2\\`\n');
  });

  it('Only merge commits on the target', async () => {
    const { results, calls } = await run(
      'compare/demo-worker-behind',
      'compare/demo-worker-merge-hotfix',
    );

    expect(results.items).toEqual([
      {
        check: 'backmerge',
        label: 'Backmerge',
        status: 'pass',
        summary: 'Only merge commits on main; nothing to merge back',
      },
    ]);
    expect(results.events.map(({ type }) => type)).toEqual(['precheck.result']);
    expect(calls).toHaveLength(2);
  });

  it('names 10 commits and counts the rest, with every SHA in the fact and the event', async () => {
    const { results } = await run(
      'compare/demo-worker-many-behind',
      'compare/demo-worker-many-hotfix',
    );

    const shas = commitsOf('compare/demo-worker-many-hotfix');
    const listed = shas
      .slice(0, 10)
      .map((sha, index) => `\`${sha.slice(0, 7)}\` Hotfix ${index + 1}`)
      .join(', ');
    const [item] = results.items;
    expect(item!.summary).toBe(`12 commits on main missing from develop: ${listed}, and 2 more`);
    expect(item!.fact).toBe([...shas].sort().join(','));
    expect(results.events.at(-1)).toMatchObject({ type: 'backmerge.required', commits: shas });
  });

  it('passes when the target stops being ahead between the two compares', async () => {
    const { results } = await run('compare/demo-worker-behind', 'compare/identical');

    expect(results.items.map(({ status }) => status)).toEqual(['pass']);
    expect(results.events.map(({ type }) => type)).toEqual(['precheck.result']);
  });

  it('runs after commits', () => {
    const order = BUILTIN_PRECHECKS.map(({ check }) => check);

    expect(order.slice(0, 2)).toEqual(['commits', 'backmerge']);
  });
});
