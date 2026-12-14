import { describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  IssueConflictError,
  parseSections,
  readItems,
  readSection,
  refreshMovedRepos,
  ReleaseUsageError,
  reviseManifest,
  UnpostedEventsError,
  type RefreshReposOptions,
  type ResolvedConfig,
} from '../../src/index.js';
import { MAX_BODY } from '../../src/release/fit.js';
import { CENTRAL, openedRelease, NOW, type Opened } from '../helpers/releases.js';

const LATER = '2026-12-14T09:00:00.000Z';
const NEW_HEAD = 'e'.repeat(40);
const MIGRATIONS = 'version: 1\nhooks:\n  migrations: ["migrations/**"]\n';

const PRECHECKS = 2;
const TESTING = 4;

const hooked = (config: ResolvedConfig, label = 'Feature flags'): ResolvedConfig => ({
  ...config,
  repos: config.repos.map((repo) => ({
    ...repo,
    prechecks: [{ id: 'flags', type: 'command' as const, run: 'flags.sh', label }],
  })),
});

const body = ({ github }: Opened, number: number) => github.issues[number - 1]!.body;

/** A section with its marker lines, as the body has it. */
function raw(text: string, id: string): string {
  const { start, end } = parseSections(text).find((section) => section.id === id)!;
  return text.slice(start, end);
}

const sectionsOf = (opened: Opened, repo: string) => [
  raw(body(opened, PRECHECKS), `precheck:${repo}`),
  raw(body(opened, TESTING), `testing:${repo}`),
];

const itemLine = (opened: Opened, number: number, id: string) =>
  body(opened, number)
    .split('\n')
    .find((line) => line.includes(`mishka:item ${id} `))!;

/** Ticks one item in the browser. */
const tickItem = (opened: Opened, number: number, id: string) =>
  opened.github.edit(number, 'blaise', (text) =>
    text.replace(`- [ ] <!-- mishka:item ${id} `, `- [x] <!-- mishka:item ${id} `),
  );

/** Revises the manifest, then refreshes what it moved, keeping the requests of the refresh. */
async function refresh(
  opened: Opened,
  options: Partial<RefreshReposOptions> = {},
  config: ResolvedConfig = opened.config,
) {
  const revised = await reviseManifest(opened.client, config, await opened.release(), {
    at: LATER,
    actor: 'octocat',
  });
  const release = await opened.release();
  const requests: string[] = [];
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: (input, init) => {
      const { pathname } = new URL(String(input));
      // A GraphQL request says which repo it is about only in its body.
      const about = pathname === '/graphql' ? ` ${String(init?.body)}` : '';
      requests.push(`${init?.method ?? 'GET'} ${pathname}${about}`);
      return opened.github.fetch(input, init);
    },
    throttle: false,
  });
  opened.github.writes.length = 0;
  const run = () =>
    refreshMovedRepos(client, config, release, {
      ...revised,
      at: LATER,
      actor: 'octocat',
      ...options,
    });
  return { run, requests, revised };
}

describe('refreshMovedRepos', () => {
  it('Only the moved repo is rechecked', async () => {
    const files: Record<string, string[]> = {};
    const opened = await openedRelease(CENTRAL, { repoFiles: { api: MIGRATIONS }, files });
    // What a person wrote and ticked, in the line endings the browser saves.
    for (const number of [PRECHECKS, TESTING]) {
      opened.github.edit(number, 'blaise', (text) =>
        `${text}\nNotes: checked by hand\n`.replaceAll('\n', '\r\n'),
      );
    }
    tickItem(opened, PRECHECKS, 'precheck:worker:migrations');
    const before = sectionsOf(opened, 'worker');
    const apiBefore = sectionsOf(opened, 'api');
    const notes = body(opened, PRECHECKS).split('<!-- mishka:end precheck:worker -->')[1];

    files['api'] = ['src/index.ts', 'migrations/002.sql'];
    opened.github.heads['api'] = NEW_HEAD;
    const seen: string[] = [];
    const { run, requests } = await refresh(
      opened,
      {
        runHook: async (hook, input) => {
          seen.push(`${input.repo.name} ${input.head} rev ${input.manifest_rev}`);
          return { status: 'pass', summary: 'ok', label: hook.label, durationMs: 1 };
        },
      },
      hooked(opened.config),
    );
    const refreshed = await run();

    expect(seen).toEqual([`api ${NEW_HEAD} rev 2`]);
    expect(requests.filter((request) => /worker/.test(request))).toEqual([]);
    expect(sectionsOf(opened, 'worker')).toEqual(before);
    expect(sectionsOf(opened, 'api')[0]).not.toEqual(apiBefore[0]);
    expect(body(opened, PRECHECKS).split('<!-- mishka:end precheck:worker -->')[1]).toBe(notes);
    expect(readSection(body(opened, PRECHECKS), 'precheck:api')).toContain('Feature flags');
    expect(readSection(body(opened, PRECHECKS), 'precheck:api')).toContain('migrations/002.sql');
    expect(refreshed.events.map((event) => 'repo' in event && event.repo)).not.toContain('worker');
    expect(refreshed.events).toContainEqual(
      expect.objectContaining({
        type: 'precheck.result',
        repo: 'api',
        check: 'Feature flags',
        at: LATER,
        actor: 'octocat',
      }),
    );
    // Everything it reports is on the release issue, and nothing is posted on a sub-issue.
    expect(opened.events().slice(-refreshed.events.length)).toEqual(refreshed.events);
    expect(opened.github.issues.slice(1).flatMap(({ comments }) => comments)).toEqual([]);
  });

  it('New PR mid-release', async () => {
    const pulls = {
      api: [{ number: 20, title: 'Add retries', mergedAt: '2026-12-10T08:00:00Z' }],
    };
    const opened = await openedRelease(CENTRAL, { pulls });
    tickItem(opened, TESTING, 'testing:api:20');

    pulls.api.push({ number: 21, title: 'Fix timeouts', mergedAt: '2026-12-13T15:00:00Z' });
    opened.github.heads['api'] = NEW_HEAD;
    // Long enough after the opening that a window counted from now would drop PR 20.
    const { run } = await refresh(opened, { at: '2027-02-01T00:00:00.000Z' });
    await run();

    expect(itemLine(opened, TESTING, 'testing:api:21')).toContain('added mid-release');
    expect(itemLine(opened, TESTING, 'testing:api:21')).toContain('- [ ]');
    expect(itemLine(opened, TESTING, 'testing:api:20')).not.toContain('added mid-release');
    expect(itemLine(opened, TESTING, 'testing:api:20')).toContain('- [x]');
  });

  it('Ticks survive a recheck', async () => {
    const files = { api: ['migrations/001.sql'] };
    const opened = await openedRelease(CENTRAL, { repoFiles: { api: MIGRATIONS }, files });
    tickItem(opened, PRECHECKS, 'precheck:api:migrations');

    files.api = ['migrations/001.sql', 'src/fix.ts'];
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    const { events } = await run();

    expect(itemLine(opened, PRECHECKS, 'precheck:api:migrations')).toContain('- [x]');
    expect(events.map(({ type }) => type)).not.toContain('checklist.changed');
  });

  it('unticks an item whose fact changed, and records it on the release issue', async () => {
    const files = { api: ['migrations/001.sql'] };
    const opened = await openedRelease(CENTRAL, { repoFiles: { api: MIGRATIONS }, files });
    tickItem(opened, PRECHECKS, 'precheck:api:migrations');

    files.api = ['migrations/001.sql', 'migrations/002.sql'];
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    await run();

    expect(itemLine(opened, PRECHECKS, 'precheck:api:migrations')).toContain('- [ ]');
    expect(opened.eventsOfType('checklist.changed')).toMatchObject([
      { section: 'precheck:api', reset: [{ item: 'precheck:api:migrations' }] },
    ]);
  });

  it('redacts what a hook says, and keeps the body under the limit', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(
      opened,
      {
        runHook: async (hook) => ({
          status: 'fail',
          summary: `ghp_FAKEFAKEFAKE ${'x'.repeat(100_000)}`,
          label: hook.label,
          durationMs: 1,
        }),
      },
      hooked(opened.config),
    );
    await run();

    expect(body(opened, PRECHECKS).length).toBeLessThanOrEqual(MAX_BODY);
    expect(body(opened, PRECHECKS)).toContain('(cut)');
    expect(body(opened, PRECHECKS)).toContain('\\[REDACTED\\]');
    expect(body(opened, PRECHECKS)).not.toContain('ghp_FAKE');
    const comments = opened.parent.comments.map((comment) => comment.body).join('\n');
    expect(comments).not.toContain('ghp_FAKE');
  });

  it('makes no call when no repo moved', async () => {
    const opened = await openedRelease();
    const { run, requests } = await refresh(opened);

    await expect(run()).resolves.toEqual({ events: [], superseded: [], ignored: [] });
    expect(requests).toEqual([]);
  });

  it.each([
    ['release.opened event', (o: Opened) => o.parent.comments.splice(0, 1)],
    ['Testing sub-issue', (o: Opened) => o.parent.subIssues.pop()],
  ])('writes nothing when the release has no %s', async (_missing, remove) => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    remove(opened);
    const { run } = await refresh(opened);

    await expect(run()).rejects.toThrow(ReleaseUsageError);
    expect(opened.github.writes).toEqual([]);
  });

  it('leaves a repo as it was when its hook is stopped', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    const stop = new AbortController();
    const hook = vi.fn<NonNullable<RefreshReposOptions['runHook']>>(async ({ label }) => {
      stop.abort();
      return { status: 'fail', summary: 'stopped', label, durationMs: 1 };
    });
    const { run } = await refresh(
      opened,
      { signal: stop.signal, runHook: hook },
      hooked(opened.config),
    );

    await expect(run()).rejects.toThrow();
    expect(hook).toHaveBeenCalledOnce();
    expect(opened.github.writes).toEqual([]);
  });

  it('writes a sub-issue again when it was edited in between, keeping the edit', async () => {
    const pulls = { api: ['Add retries'] };
    const opened = await openedRelease(CENTRAL, { pulls });
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    const { fetch } = opened.github;
    let reads = 0;
    opened.github.fetch = async (input, init) => {
      // A tick lands between the guarded read of Testing and its write.
      if (!init?.method || init.method === 'GET') {
        if (String(input).endsWith(`/issues/${TESTING}`) && ++reads === 2) {
          tickItem(opened, TESTING, 'testing:api:1');
        }
      }
      return fetch(input, init);
    };
    pulls.api.push('Fix timeouts');
    await run();

    expect(itemLine(opened, TESTING, 'testing:api:1')).toContain('- [x]');
    expect(readItems(readSection(body(opened, TESTING), 'testing:api')!).size).toBe(2);
  });

  it('gives up without writing over a sub-issue that keeps changing', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    const { fetch } = opened.github;
    let reads = 0;
    opened.github.fetch = async (input, init) => {
      if (String(input).endsWith(`/issues/${PRECHECKS}`) && (init?.method ?? 'GET') === 'GET') {
        opened.github.edit(PRECHECKS, 'blaise', (text) => `${text}${++reads}`);
      }
      return fetch(input, init);
    };

    await expect(run()).rejects.toThrow(IssueConflictError);
    expect(opened.github.writes).toEqual([]);
  });

  it('reports the events it could not post', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    opened.github.failures.when = (method, path) => method === 'POST' && path.endsWith('/comments');

    const error = await run().catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(UnpostedEventsError);
    expect((error as UnpostedEventsError).events[0]).toMatchObject({
      type: 'precheck.result',
      repo: 'api',
    });
  });

  it('records the time of the opening, not of the revision, as what mid-release means', async () => {
    const pulls = { api: [{ number: 7, title: 'Just after', mergedAt: NOW.replace('.000', '') }] };
    const opened = await openedRelease(CENTRAL, { pulls });
    opened.github.heads['api'] = NEW_HEAD;
    const { run } = await refresh(opened);
    await run();

    // Merged at the very moment of the opening is not after it.
    expect(itemLine(opened, TESTING, 'testing:api:7')).not.toContain('added mid-release');
  });
});
