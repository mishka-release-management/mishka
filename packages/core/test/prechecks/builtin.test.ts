import { describe, expect, it } from 'vitest';
import {
  buildDeployView,
  createGitHubClient,
  GitHubApiError,
  parseCentralConfig,
  renderEventComment,
  renderSections,
  runBuiltinPrechecks,
  toPrechecksView,
  type AuditEvent,
  type BuiltinPrecheck,
  type Manifest,
  type PrecheckItem,
  type ResolvedRepo,
} from '../../src/index.js';
import { commitsPrecheck } from '../../src/prechecks/builtin/commits.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const SHA = 'ba402f8b3a29d994f3f77b25a3495afcfcd56a8a';
const AT = '2026-12-13T10:00:00Z';
const AHEAD = 'compare/demo-api-ahead';
const IDENTICAL = 'compare/identical';

const repo = (name: string, target = 'main'): ResolvedRepo => ({
  name,
  repo: `mishka-demo/${name}`,
  source: 'develop',
  target,
});

const compareUrl = (name: string, base = 'main') =>
  `https://api.github.com/repos/mishka-demo/${name}/compare/${base}...${SHA}?per_page=100&page=1`;

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  return { client, calls: () => fake.requests.map(({ url }) => url) };
}

/** A check that returns the given items, and notes that it ran. */
function fake(
  check: string,
  ran: string[],
  { runsWhenUnchanged = true, events = [] as AuditEvent[], items = 1 } = {},
): BuiltinPrecheck {
  return {
    check,
    runsWhenUnchanged,
    async run() {
      ran.push(check);
      const item: PrecheckItem = { check, label: check, status: 'pass', summary: `${check} is ok` };
      return { items: Array.from({ length: items }, () => item), events };
    },
  };
}

const failing = (check: string, error: unknown): BuiltinPrecheck => ({
  check,
  runsWhenUnchanged: true,
  run: async () => {
    throw error;
  },
});

const result = (check: string, status: string, summary: string) => ({
  v: 1,
  type: 'precheck.result',
  repo: 'demo-api',
  check,
  status,
  summary,
  at: AT,
});

describe('built-in precheck engine', () => {
  it('Results are recorded', async () => {
    const { client, calls } = await clientFor(AHEAD);
    const ran: string[] = [];
    const backmerge: AuditEvent = {
      v: 1,
      type: 'backmerge.required',
      repo: 'demo-api',
      commits: [SHA],
      at: AT,
    };
    const checks = [fake('first', ran, { items: 2, events: [backmerge] }), fake('second', ran)];

    const { items, events } = await runBuiltinPrechecks(client, repo('demo-api'), SHA, checks, {
      at: AT,
      actor: 'octocat',
    });

    expect(ran).toEqual(['first', 'second']);
    expect(items.map(({ check }) => check)).toEqual(['first', 'first', 'second']);
    const first = { ...result('first', 'pass', 'first is ok'), actor: 'octocat' };
    const second = { ...result('second', 'pass', 'second is ok'), actor: 'octocat' };
    expect(events).toEqual([first, first, backmerge, second]);
    for (const event of events) expect(() => renderEventComment(event)).not.toThrow();
    // One comparison, from the target to the frozen SHA, shared by every check.
    expect(calls()).toEqual([compareUrl('demo-api')]);
  });

  it('A check fails to run', async () => {
    const { client } = await clientFor(AHEAD);
    const ran: string[] = [];
    const checks = [
      failing('broken', new Error('No migrations\n  directory')),
      fake('second', ran),
    ];

    const { items, events } = await runBuiltinPrechecks(client, repo('demo-api'), SHA, checks, {
      at: AT,
    });

    const summary = 'Could not run: No migrations directory';
    expect(items[0]).toEqual({ check: 'broken', label: 'broken', status: 'fail', summary });
    expect(events[0]).toEqual(result('broken', 'fail', summary));
    expect(ran).toEqual(['second']);
    expect(items.map(({ check }) => check)).toEqual(['broken', 'second']);
  });

  it('reports a check that breaks its contract as failed, and gives checks the run time', async () => {
    const { client } = await clientFor(AHEAD);
    const seen: { at: string; actor?: string }[] = [];
    const blank = {
      check: 'blank',
      runsWhenUnchanged: true,
      run: async ({ at, actor }: { at: string; actor?: string }) => {
        seen.push({ at, ...(actor !== undefined && { actor }) });
        return {
          items: [{ check: 'blank', label: 'Blank', status: 'pass' as const, summary: ' ' }],
        };
      },
    };
    const noFact = {
      check: 'nofact',
      runsWhenUnchanged: true,
      run: async () => ({
        items: [{ check: 'nofact', label: 'No fact', status: 'manual' as const, summary: 'x' }],
      }),
    };

    const { items } = await runBuiltinPrechecks(client, repo('demo-api'), SHA, [blank, noFact], {
      at: AT,
      actor: 'dana',
    });

    expect(seen).toEqual([{ at: AT, actor: 'dana' }]);
    expect(items.map(({ status, summary }) => [status, summary])).toEqual([
      ['fail', 'Could not run: it returned an item with a blank summary'],
      ['fail', 'Could not run: it returned a manual item with no fact'],
    ]);
  });

  it('keeps tokens out of the reason a check could not run', async () => {
    const { client } = await clientFor(AHEAD);
    const message =
      'ghp_REDACTED github_pat_REDACTED https://x:hunter2@github.com/a ' +
      'Bearer REDACTEDREDACTEDREDACTED';

    const { items } = await runBuiltinPrechecks(client, repo('demo-api'), SHA, [
      failing('broken', message),
    ]);

    expect(items[0]!.summary).toBe(
      'Could not run: [REDACTED] [REDACTED] https://[REDACTED]@github.com/a Bearer [REDACTED]',
    );
  });

  it('cuts a long reason', async () => {
    const { client } = await clientFor(AHEAD);

    const { items } = await runBuiltinPrechecks(client, repo('demo-api'), SHA, [
      failing('broken', new Error('x'.repeat(1000))),
    ]);

    expect(items[0]!.summary).toBe(`Could not run: ${'x'.repeat(299)}…`);
  });

  it('skips a check that needs changes on an unchanged repo', async () => {
    const { client } = await clientFor(IDENTICAL);
    const ran: string[] = [];
    const checks = [fake('always', ran), fake('changes', ran, { runsWhenUnchanged: false })];

    await runBuiltinPrechecks(client, repo('demo-api'), SHA, checks);

    expect(ran).toEqual(['always']);
  });

  it('fails as a whole when the repo cannot be compared', async () => {
    const { client } = await clientFor('compare/ref-not-found');

    await expect(runBuiltinPrechecks(client, repo('demo-api'), SHA)).rejects.toThrow(
      GitHubApiError,
    );
  });
});

describe('commits ahead', () => {
  it('Repo with changes', async () => {
    const { client, calls } = await clientFor(AHEAD);

    const results = await runBuiltinPrechecks(client, repo('demo-api'), SHA, [commitsPrecheck], {
      at: AT,
    });

    const url = `https://github.com/mishka-demo/demo-api/compare/main...${SHA}`;
    expect(results.status).toBe('changed');
    expect(results.events).toEqual([result('commits', 'pass', '4 commits ahead')]);
    expect(renderSections('prechecks', toPrechecksView([results]))[0]!.content).toBe(
      `### demo-api\n\n- **Pass:** [Commits ahead](${url}): 4 commits ahead\n`,
    );
    expect(calls()).toEqual([compareUrl('demo-api')]);
  });

  it('Repo with no changes', async () => {
    const { client } = await clientFor(IDENTICAL);

    const results = await runBuiltinPrechecks(client, repo('demo-worker'), SHA, [commitsPrecheck]);

    expect(results.status).toBe('unchanged');
    expect(results.items).toEqual([
      {
        check: 'commits',
        label: 'Commits ahead',
        status: 'pass',
        summary: 'No commits ahead of main; nothing to deploy',
      },
    ]);

    const config = parseCentralConfig(
      [
        'version: 1',
        'repos:',
        '  - { name: demo-worker, repo: mishka-demo/demo-worker, source: develop, target: main }',
        'environments:',
        '  - { name: uat }',
        'deploy_order: [demo-worker]',
      ].join('\n'),
      'mishka.yml',
    );
    const manifest: Manifest = {
      v: 1,
      rev: 1,
      env: 'uat',
      repos: { 'demo-worker': { sha: SHA, status: results.status } },
    };
    const [step] = buildDeployView(config, manifest).environments[0]!.steps;
    expect(step!.repos).toEqual([{ name: 'demo-worker', skipped: true }]);
  });

  it('says "1 commit ahead" for one', async () => {
    const fixture = loadFixture(AHEAD);
    const body = fixture.body as { commits: unknown[] };
    const { client } = await clientFor({
      ...fixture,
      body: { ...body, ahead_by: 1, commits: body.commits.slice(0, 1) },
    });

    const { items } = await runBuiltinPrechecks(client, repo('demo-api'), SHA);

    expect(items[0]!.summary).toBe('1 commit ahead');
  });

  it('encodes a target branch name that could break the link', async () => {
    const { client } = await clientFor(AHEAD);

    const { items } = await runBuiltinPrechecks(
      client,
      repo('demo-api', 'release/v1)#<@ops>'),
      SHA,
    );

    expect(items[0]!.url).toBe(
      `https://github.com/mishka-demo/demo-api/compare/release/v1%29%23%3C%40ops%3E...${SHA}`,
    );
  });
});

describe('toPrechecksView', () => {
  const item: PrecheckItem = {
    check: 'migrations',
    label: 'Migrations',
    status: 'manual',
    summary: '1 new file',
    fact: '0001.sql',
  };
  const results = (items: PrecheckItem[]) => ({
    repo: 'demo-api',
    status: 'changed' as const,
    items,
    events: [],
  });

  it('gives a manual item its ID and fact', () => {
    expect(toPrechecksView([results([item])]).repos).toEqual([
      {
        name: 'demo-api',
        items: [
          {
            label: 'Migrations',
            summary: '1 new file',
            status: 'manual',
            id: 'precheck:demo-api:migrations',
            fact: '0001.sql',
          },
        ],
      },
    ]);
  });

  it('refuses a manual item without a fact', () => {
    const factless: PrecheckItem = { ...item };
    delete factless.fact;

    expect(() => toPrechecksView([results([factless])])).toThrow('has no fact');
  });
});
