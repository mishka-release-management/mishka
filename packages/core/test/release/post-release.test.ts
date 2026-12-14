import { describe, expect, it } from 'vitest';
import {
  parseSections,
  postReleaseBackmerge,
  readItems,
  readSection,
  ReleaseUsageError,
  UnpostedEventsError,
  writeManifest,
} from '../../src/index.js';
import { META, SHAS } from '../helpers/fake-github.js';
import { CENTRAL, NOW, openedRelease, type Opened } from '../helpers/releases.js';

const [API, WORKER] = [SHAS['api']!, SHAS['worker']!];
const HOTFIX = '1'.repeat(40);
const LATER = '2'.repeat(40);
const SECTION = 'release:backmerge';

const detect = async ({ client, config, release }: Opened, bot?: string) =>
  postReleaseBackmerge(client, config, await release(), {
    at: NOW,
    actor: 'octocat',
    ...(bot !== undefined && { bot }),
  });

/** The `backmerge.required` events of the release issue. */
const required = (opened: Opened) => opened.eventsOfType('backmerge.required');

const items = (opened: Opened) => [
  ...readItems(readSection(opened.parent.body, SECTION) ?? '').values(),
];

const tickItem = (opened: Opened, id: string) =>
  opened.github.edit(1, 'ada', (body) =>
    body.replace(`- [ ] <!-- mishka:item ${id}`, `- [x] <!-- mishka:item ${id}`),
  );

const fix = (sha: string) => ({ sha, files: ['src/fix.ts'] });
const merge = (sha: string) => ({ sha, files: [] });

/** A release after which api's main has a hotfix that develop lacks. */
async function drifted() {
  const opened = await openedRelease();
  opened.github.mainOnly['api'] = [fix(HOTFIX)];
  return opened;
}

describe('postReleaseBackmerge', () => {
  it('Fix landed on main during the release', async () => {
    const opened = await drifted();
    const before = opened.parent.body;

    const result = await detect(opened);

    expect(result.missing).toEqual([{ repo: 'api', sha: API, commits: [HOTFIX] }]);
    expect(readSection(opened.parent.body, SECTION)).toContain('### Post-release backmerge');
    expect(items(opened)).toMatchObject([
      {
        id: 'backmerge:api',
        checked: false,
        text: 'Post-release backmerge for api: merge main into develop (1 commit)',
      },
    ]);
    expect(required(opened)).toEqual([
      {
        v: 1,
        type: 'backmerge.required',
        repo: 'api',
        commits: [HOTFIX],
        at: NOW,
        actor: 'octocat',
      },
    ]);
    // After the gates, with everything else as it was.
    const ids = parseSections(opened.parent.body).map(({ id }) => id);
    expect(ids.at(-1)).toBe(SECTION);
    for (const id of ids.slice(0, -1)) {
      expect(readSection(opened.parent.body, id)).toBe(readSection(before, id));
    }
  });

  it('No drift', async () => {
    const opened = await openedRelease();
    const before = opened.parent.body;

    await expect(detect(opened)).resolves.toEqual({ missing: [], ignored: [] });

    expect(opened.parent.body).toBe(before);
    expect(required(opened)).toEqual([]);
    expect(opened.github.writes).toEqual([]);
  });

  it('Run twice', async () => {
    const opened = await drifted();
    await detect(opened);
    opened.github.writes.length = 0;

    await detect(opened);

    expect(opened.github.writes).toEqual([]);
    expect(required(opened)).toHaveLength(1);
  });

  it('adds nothing for merge commits that change nothing', async () => {
    const opened = await openedRelease();
    opened.github.mainOnly['api'] = [merge(HOTFIX)];

    await expect(detect(opened)).resolves.toMatchObject({ missing: [] });
    expect(opened.github.writes).toEqual([]);
  });

  it('counts the merge commits that come with a fix', async () => {
    const opened = await openedRelease();
    opened.github.mainOnly['api'] = [merge(LATER), fix(HOTFIX)];

    await expect(detect(opened)).resolves.toMatchObject({
      missing: [{ commits: [LATER, HOTFIX] }],
    });
  });

  it('lists a shipped SHA that the source branch lost', async () => {
    const opened = await openedRelease();
    opened.github.missing['api'] = [API];

    await detect(opened);

    expect(items(opened)).toMatchObject([
      {
        text: `Post-release backmerge for api: merge main into develop (1 commit); shipped \`${API.slice(0, 7)}\` is not on develop`,
      },
    ]);
    expect(required(opened)).toMatchObject([{ repo: 'api', commits: [API] }]);
  });

  it('makes one item when both checks find commits, naming each commit once', async () => {
    const opened = await openedRelease();
    opened.github.missing['api'] = [API];
    opened.github.mainOnly['api'] = [fix(API), fix(HOTFIX)];

    await detect(opened);

    expect(items(opened)).toMatchObject([
      { id: 'backmerge:api', text: expect.stringContaining('(2 commits); shipped') },
    ]);
    expect(required(opened)).toMatchObject([{ commits: [API, HOTFIX] }]);
  });

  it('keeps ticks and notes when another repo drifts later', async () => {
    const opened = await drifted();
    await detect(opened);
    tickItem(opened, 'backmerge:api');
    opened.github.edit(1, 'ada', (body) => `${body}\nA note.\n`);
    opened.github.mainOnly['worker'] = [fix(LATER)];

    await detect(opened);

    expect(items(opened)).toMatchObject([
      { id: 'backmerge:api', checked: true },
      { id: 'backmerge:worker', checked: false },
    ]);
    expect(opened.parent.body).toContain('A note.');
    expect(required(opened).map((event) => 'repo' in event && event.repo)).toEqual([
      'api',
      'worker',
    ]);
    expect(opened.eventsOfType('checklist.changed')).toEqual([]);
  });

  it('unticks the item and posts again when the missing commits change', async () => {
    const opened = await drifted();
    await detect(opened);
    tickItem(opened, 'backmerge:api');
    opened.github.mainOnly['api'] = [fix(HOTFIX), fix(LATER)];

    await detect(opened);

    expect(items(opened)).toMatchObject([{ id: 'backmerge:api', checked: false }]);
    expect(required(opened)).toHaveLength(2);
    expect(opened.eventsOfType('checklist.changed')).toMatchObject([
      { section: SECTION, reset: [{ item: 'backmerge:api' }] },
    ]);
  });

  it('finds a hotfix on the target of a repo that shipped unchanged', async () => {
    const opened = await openedRelease(CENTRAL, { unchanged: ['worker'] });
    opened.github.mainOnly['worker'] = [fix(HOTFIX)];

    await detect(opened);

    expect(items(opened)).toMatchObject([
      {
        id: 'backmerge:worker',
        text: 'Post-release backmerge for worker: merge main into develop (1 commit)',
      },
    ]);
    expect(required(opened)).toMatchObject([{ repo: 'worker', commits: [HOTFIX] }]);
  });

  it('does not check the shipped SHA of an unchanged repo', async () => {
    const opened = await openedRelease(CENTRAL, { unchanged: ['worker'] });
    opened.github.missing['worker'] = [WORKER];

    await expect(detect(opened)).resolves.toMatchObject({ missing: [] });
    expect(opened.github.writes).toEqual([]);
  });

  it('does not believe an event from someone who is not trusted', async () => {
    const opened = await drifted();
    opened.comment(
      { v: 1, type: 'backmerge.required', repo: 'api', commits: [HOTFIX], at: NOW },
      'mallory',
    );

    const result = await detect(opened);

    expect(result.ignored).toMatchObject([{ author: 'mallory' }]);
    expect(required(opened)).toHaveLength(2);
  });

  it("believes the App bot's event", async () => {
    const opened = await drifted();
    opened.comment(
      { v: 1, type: 'backmerge.required', repo: 'api', commits: [HOTFIX], at: NOW },
      'mishka[bot]',
    );

    await detect(opened, 'mishka[bot]');

    expect(required(opened)).toHaveLength(1);
  });

  it('posts the event on the next run when posting failed', async () => {
    const opened = await drifted();
    opened.github.failures.when = (_method, path) => path.endsWith('/comments');
    await expect(detect(opened)).rejects.toThrow(UnpostedEventsError);
    opened.github.failures.when = undefined;

    await detect(opened);

    expect(required(opened)).toHaveLength(1);
  });

  it('writes nothing when the release moved on while it was comparing', async () => {
    const opened = await drifted();
    const release = await opened.release();
    opened.github.edit(1, 'octocat', (body) =>
      writeManifest(body, { ...release.manifest, rev: 2 }, { repo: META, number: 1 }),
    );

    await expect(
      postReleaseBackmerge(opened.client, opened.config, release, { at: NOW }),
    ).rejects.toThrow(ReleaseUsageError);
    expect(opened.github.writes).toEqual([]);
  });

  it('names a very long list of commits in a comment GitHub accepts', async () => {
    const opened = await openedRelease();
    const commits = Array.from({ length: 2000 }, (_, i) => i.toString(16).padStart(40, '0'));
    opened.github.mainOnly['api'] = commits.map(fix);

    const result = await detect(opened);
    await detect(opened);

    expect(result.missing[0]!.commits).toHaveLength(2000);
    expect(items(opened)[0]!.text).toContain('(2000 commits)');
    expect(required(opened)).toMatchObject([{ commits: commits.slice(-1000) }]);
    expect(Math.max(...opened.parent.comments.map(({ body }) => body.length))).toBeLessThan(65_536);
  });
});
