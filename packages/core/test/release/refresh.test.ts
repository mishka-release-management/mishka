import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  parseSections,
  promoteRelease,
  readItems,
  readSection,
  refreshRelease,
  ReleaseUsageError,
  reviseManifest,
  syncDeploys,
  UnpostedEventsError,
  waiveGate,
  type RefreshOptions,
} from '../../src/index.js';
import { limitPrs } from '../../src/release/fit.js';
import { sectionSha, type TestingView } from '../../src/render/render.js';
import { SHAS } from '../helpers/fake-github.js';
import { CENTRAL, openedRelease, type Opened } from '../helpers/releases.js';

const LATER = '2026-12-14T09:00:00.000Z';
const NEW_HEAD = 'e'.repeat(40);
const NEWER_HEAD = 'f'.repeat(40);
const [PRECHECKS, DEPLOY, TESTING] = [2, 3, 4];

const passing: NonNullable<RefreshOptions['runHook']> = async ({ label }) => ({
  status: 'pass',
  summary: 'ok',
  label,
  durationMs: 1,
});

const refresh = async (opened: Opened, options: Partial<RefreshOptions> = {}) =>
  refreshRelease(opened.client, opened.config, await opened.release(), {
    at: LATER,
    actor: 'octocat',
    runHook: passing,
    ...options,
  });

const body = ({ github }: Opened, number: number) => github.issues[number - 1]!.body;
const shaOf = (opened: Opened, number: number, id: string) =>
  sectionSha(readSection(body(opened, number), id)!);

const tickItem = (opened: Opened, number: number, id: string) =>
  opened.github.edit(number, 'blaise', (text) =>
    text.replace(`- [ ] <!-- mishka:item ${id} `, `- [x] <!-- mishka:item ${id} `),
  );
const isTicked = (opened: Opened, number: number, section: string, id: string) =>
  readItems(readSection(body(opened, number), section)!).get(id)!.checked;

const promote = async (opened: Opened) => {
  opened.tick('uat');
  await promoteRelease(opened.client, opened.config, await opened.release(), {
    to: 'staging',
    at: LATER,
    actor: 'octocat',
    runHook: passing,
  });
};

describe('refreshRelease', () => {
  it('writes nothing on a freshly opened release', async () => {
    const opened = await openedRelease(CENTRAL, { unchanged: ['worker'] });

    for (const repo of ['api', 'worker']) {
      const sha = SHAS[repo];
      expect(shaOf(opened, PRECHECKS, `precheck:${repo}`)).toBe(sha);
      expect(shaOf(opened, TESTING, `testing:${repo}`)).toBe(sha);
    }
    expect(parseSections(body(opened, PRECHECKS))).toHaveLength(2);
    await expect(refresh(opened)).resolves.toMatchObject({ rev: 1, moved: [], refreshed: [] });
    expect(opened.github.writes).toEqual([]);
  });

  it('unticks what was signed off or deployed for the earlier SHAs', async () => {
    const opened = await openedRelease();
    opened.github.runs.push({ repo: 'api', id: 7, sha: SHAS['api']!, environment: 'uat' });
    await syncDeploys(opened.client, opened.config, await opened.release(), {
      at: LATER,
      actor: 'octocat',
    });
    await promote(opened);
    expect(isTicked(opened, DEPLOY, 'deploy:uat', 'deploy:uat:api')).toBe(true);
    opened.github.writes.length = 0;
    await refresh(opened);
    expect(opened.github.writes).toEqual([]);

    opened.github.heads['api'] = NEW_HEAD;
    const refreshed = await refresh(opened);

    expect(isTicked(opened, 1, 'gates:uat', 'gate:uat:signoff')).toBe(false);
    expect(readSection(body(opened, 1), 'gates:uat')).toContain('not checked yet');
    expect(isTicked(opened, DEPLOY, 'deploy:uat', 'deploy:uat:api')).toBe(false);
    expect(readSection(body(opened, DEPLOY), 'deploy:uat')).toContain(
      'Deployed `aaaaaaa`, not the manifest SHA',
    );
    const changed = refreshed.events.filter((event) => event.type === 'checklist.changed');
    expect(changed.map((event) => event.section)).toEqual(['gates:uat', 'deploy:uat']);
    expect(opened.events().slice(-refreshed.events.length)).toEqual(refreshed.events);
  });

  // Each write of a refresh after its revision, failed once.
  it.each([
    ['the Prechecks section', 'PATCH', `/issues/${PRECHECKS}`],
    ['the Testing section', 'PATCH', `/issues/${TESTING}`],
    ['the Deploy section', 'PATCH', `/issues/${DEPLOY}`],
    ['the candidate tag', 'POST', '/acme/api/git/refs'],
  ])('finishes on the next run after failing to write %s', async (_what, method, end) => {
    const opened = await openedRelease(
      CENTRAL.replace('release:\n', 'release:\n  rc_tags: true\n'),
    );
    await promote(opened);
    opened.github.heads['api'] = NEW_HEAD;
    opened.github.failures.when = (made, path) => made === method && path.endsWith(end);
    // Something must be ticked for the Deploy section to change.
    tickItem(opened, DEPLOY, 'deploy:uat:api');
    await expect(refresh(opened)).rejects.toThrow();
    opened.github.failures.when = undefined;

    const again = await refresh(opened);

    expect(again.moved).toEqual([]);
    expect(shaOf(opened, PRECHECKS, 'precheck:api')).toBe(NEW_HEAD);
    expect(shaOf(opened, TESTING, 'testing:api')).toBe(NEW_HEAD);
    expect(isTicked(opened, 1, 'gates:uat', 'gate:uat:signoff')).toBe(false);
    expect(isTicked(opened, DEPLOY, 'deploy:uat', 'deploy:uat:api')).toBe(false);
    expect(opened.github.tags['api']).toMatchObject({ 'rel/1.4.0-rc.2': NEW_HEAD });
    opened.github.writes.length = 0;
    await refresh(opened);
    expect(opened.github.writes).toEqual([]);
  });

  it('finishes on the next run after failing to write the gates sections', async () => {
    const opened = await openedRelease();
    tickItem(opened, 1, 'gate:uat:signoff');
    opened.github.heads['api'] = NEW_HEAD;
    let writes = 0;
    // The first write of the release issue is the revision, the second the gates.
    opened.github.failures.when = (method, path) =>
      method === 'PATCH' && path.endsWith('/issues/1') && ++writes === 2;
    await expect(refresh(opened)).rejects.toThrow();
    expect(isTicked(opened, 1, 'gates:uat', 'gate:uat:signoff')).toBe(true);
    opened.github.failures.when = undefined;

    await refresh(opened);

    expect(isTicked(opened, 1, 'gates:uat', 'gate:uat:signoff')).toBe(false);
    expect(opened.eventsOfType('checklist.changed')).toMatchObject([{ section: 'gates:uat' }]);
  });

  describe('a manifest.revised that could not be posted', () => {
    const loseComments = (opened: Opened) =>
      (opened.github.failures.when = (_, path) => path.endsWith('/comments'));
    const revisions = (opened: Opened) =>
      opened.eventsOfType('manifest.revised').filter((e) => e.type === 'manifest.revised');
    const compare = (old: string, sha: string) =>
      `https://github.com/acme/api/compare/${old}...${sha}`;

    /** Revises to each head in turn, losing every event. */
    async function lose(opened: Opened, ...heads: string[]) {
      loseComments(opened);
      for (const head of heads) {
        opened.github.heads['api'] = head;
        await expect(
          reviseManifest(opened.client, opened.config, await opened.release(), { at: LATER }),
        ).rejects.toThrow(UnpostedEventsError);
      }
      opened.github.failures.when = undefined;
    }

    it('is posted by the next run, so that waivers count again', async () => {
      const opened = await openedRelease();
      opened.github.heads['api'] = NEW_HEAD;
      loseComments(opened);
      await expect(refresh(opened)).rejects.toThrow(UnpostedEventsError);
      opened.github.failures.when = undefined;

      const again = await refresh(opened);

      const posted = {
        type: 'manifest.revised',
        rev: 2,
        repos: [
          {
            repo: 'api',
            old_sha: SHAS['api'],
            new_sha: NEW_HEAD,
            compare_url: compare(SHAS['api']!, NEW_HEAD),
          },
        ],
        at: LATER,
        actor: 'octocat',
      };
      expect(revisions(opened).slice(1)).toMatchObject([posted]);
      expect(again.events[0]).toMatchObject(posted);
      await waiveGate(opened.client, opened.config, await opened.release(), {
        gate: 'cr-approved',
        reason: 'CAB approved offline',
        at: LATER,
        actor: 'octocat',
      });
      opened.github.writes.length = 0;
      await refresh(opened);
      expect(opened.github.writes).toEqual([]);
      expect(readSection(body(opened, 1), 'gates:uat')).toContain('waived');
    });

    it('is posted once for the current revision when several are missing', async () => {
      const opened = await openedRelease();
      await lose(opened, NEW_HEAD, NEWER_HEAD);

      await refresh(opened);

      expect(revisions(opened).map(({ rev }) => rev)).toEqual([1, 3]);
      expect(revisions(opened)[1]!.repos).toEqual([
        {
          repo: 'api',
          old_sha: SHAS['api'],
          new_sha: NEWER_HEAD,
          compare_url: compare(SHAS['api']!, NEWER_HEAD),
        },
      ]);
      opened.github.writes.length = 0;
      await refresh(opened);
      expect(opened.github.writes).toEqual([]);
    });

    it('names every repo when the missing revisions undid one another', async () => {
      const opened = await openedRelease();
      await lose(opened, NEW_HEAD, SHAS['api']!);

      await refresh(opened);

      expect(revisions(opened)[1]).toMatchObject({ rev: 3 });
      expect(revisions(opened)[1]!.repos).toEqual(
        ['api', 'worker'].map((repo) => ({ repo, old_sha: SHAS[repo], new_sha: SHAS[repo] })),
      );
      opened.github.writes.length = 0;
      await refresh(opened);
      expect(opened.github.writes).toEqual([]);
    });
  });

  it('records a candidate tag whose event could not be posted', async () => {
    const opened = await openedRelease(
      CENTRAL.replace('release:\n', 'release:\n  rc_tags: true\n'),
    );
    opened.github.heads['api'] = NEW_HEAD;
    opened.github.failures.when = (_, path, sent) =>
      path.endsWith('/comments') && JSON.stringify(sent).includes('tag.created');
    await expect(refresh(opened)).rejects.toMatchObject({ exitCode: 2 });
    opened.github.failures.when = undefined;

    await refresh(opened);

    const tagged = opened
      .eventsOfType('tag.created')
      .filter((event) => event.type === 'tag.created' && event.tag === 'rel/1.4.0-rc.2');
    expect(tagged.map((event) => 'repo' in event && event.repo)).toEqual(['api', 'worker']);
  });

  it('writes both sections of a repo before it posts, and says what it could not', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;
    opened.github.failures.when = (_, path, sent) =>
      path.endsWith('/comments') && JSON.stringify(sent).includes('precheck.result');

    const error = await refresh(opened).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(UnpostedEventsError);
    expect(shaOf(opened, TESTING, 'testing:api')).toBe(NEW_HEAD);
  });

  it.each([
    // While its hook runs, before either section is written.
    ['both sections', 'the hook', SHAS['api']],
    // Once Prechecks is written, ahead of Testing.
    ['the Testing section', 'the Prechecks write', NEW_HEAD],
  ])(
    'leaves %s to the newer run when the repo moves again during %s',
    async (_left, moment, prechecksSha) => {
      const opened = await openedRelease();
      opened.github.heads['api'] = NEW_HEAD;
      /** What a second refresh does first: its revision. */
      const revise = () =>
        opened.github.edit(1, 'octocat', (text) => text.replaceAll(NEW_HEAD, NEWER_HEAD));
      const { fetch } = opened.github;
      const client = await createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        throttle: false,
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          const made = init?.method === 'PATCH' && String(input).endsWith(`/issues/${PRECHECKS}`);
          if (moment === 'the Prechecks write' && made) revise();
          return response;
        },
      });
      const config = {
        ...opened.config,
        repos: opened.config.repos.map((repo) => ({
          ...repo,
          prechecks: [{ id: 'x', type: 'command' as const, run: 'x', label: 'x' }],
        })),
      };

      const refreshed = await refreshRelease(client, config, await opened.release(), {
        at: LATER,
        actor: 'octocat',
        runHook: async (hook, input, options) => {
          if (moment === 'the hook') revise();
          return passing(hook, input, options);
        },
      });

      expect(refreshed.superseded).toEqual(['api']);
      expect(refreshed.refreshed).toEqual([]);
      expect(shaOf(opened, PRECHECKS, 'precheck:api')).toBe(prechecksSha);
      expect(shaOf(opened, TESTING, 'testing:api')).toBe(SHAS['api']);
    },
  );

  it.each([
    ['closed', { type: 'release.closed' as const, version: '1.4.0', tags: [] }],
    ['cancelled', { type: 'release.cancelled' as const, version: '1.4.0', reason: 'no' }],
  ])('writes nothing on a release recorded as %s', async (_how, event) => {
    const opened = await openedRelease();
    opened.comment({ v: 1, ...event, at: LATER, actor: 'octocat' });
    opened.github.heads['api'] = NEW_HEAD;

    await expect(refresh(opened)).rejects.toThrow(ReleaseUsageError);
    expect(opened.github.writes).toEqual([]);
  });

  it('writes nothing for an actor who is not a release owner', async () => {
    const opened = await openedRelease();
    opened.github.heads['api'] = NEW_HEAD;

    await expect(refresh(opened, { actor: 'mallory' })).rejects.toThrow(ReleaseUsageError);
    expect(opened.github.writes).toEqual([]);
  });

  it('writes nothing when a sub-issue is missing, the revision included', async () => {
    const opened = await openedRelease();
    opened.parent.subIssues.pop();
    opened.github.heads['api'] = NEW_HEAD;

    await expect(refresh(opened)).rejects.toThrow('no Testing sub-issue');
    expect(opened.github.writes).toEqual([]);
  });
});

describe('limitPrs', () => {
  const pr = (number: number, midRelease = false) => ({
    number,
    title: 't',
    author: 'ada',
    url: `https://github.com/acme/api/pull/${number}`,
    id: `testing:api:${number}`,
    fact: String(number),
    ...(midRelease && { midRelease }),
  });
  /** Oldest merge first, as the inventory lists them. */
  const repo: TestingView['repos'][number] = {
    name: 'api',
    prs: [pr(1), pr(2), pr(3), pr(4, true), pr(5, true)],
  };
  const kept = (limit: number) => limitPrs(repo, limit).prs.map(({ number }) => number);

  it('drops the oldest first, and those added mid-release last', () => {
    expect(kept(5)).toEqual([1, 2, 3, 4, 5]);
    expect(kept(3)).toEqual([3, 4, 5]);
    expect(kept(1)).toEqual([5]);
    expect(kept(0)).toEqual([]);
    expect(limitPrs(repo, 3).more).toContain('2 more pull requests');
  });
});
