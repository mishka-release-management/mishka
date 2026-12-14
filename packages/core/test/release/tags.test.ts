import { describe, expect, it } from 'vitest';
import {
  releaseTagName,
  reviseManifest,
  TagConflictError,
  tagRevision,
  tagShipped,
  type Manifest,
  type OpenRelease,
} from '../../src/index.js';
import { SHAS } from '../helpers/fake-github.js';
import { CENTRAL, NOW, openedRelease, type Opened } from '../helpers/releases.js';

const OPTIONS = { at: NOW, actor: 'octocat' };
const DEF = `def456${'0'.repeat(34)}`;
const OTHER = `abc123${'0'.repeat(34)}`;
const RC = CENTRAL.replace('release:\n', 'release:\n  rc_tags: true\n');

/** The open release, with these repos in its manifest. */
async function releaseWith(opened: Opened, repos: Manifest['repos']): Promise<OpenRelease> {
  const release = await opened.release();
  return { ...release, manifest: { ...release.manifest, repos } };
}

const changed = (sha: string) => ({ sha, status: 'changed' as const });
const unchanged = (sha: string) => ({ sha, status: 'unchanged' as const });
const tagged = (opened: Opened) => opened.eventsOfType('tag.created');

describe('Release tags', () => {
  it('Tag changed repos', async () => {
    const opened = await openedRelease();
    const release = await releaseWith(opened, {
      api: changed(DEF),
      worker: unchanged(SHAS['worker']!),
    });

    const created = await tagShipped(opened.client, opened.config, release, OPTIONS);

    expect(opened.github.tags).toEqual({ api: { 'rel/1.4.0': DEF } });
    expect(created).toEqual([{ repo: 'api', tag: 'rel/1.4.0', sha: DEF }]);
    expect(tagged(opened)).toEqual([
      { v: 1, type: 'tag.created', repo: 'api', tag: 'rel/1.4.0', sha: DEF, ...OPTIONS },
    ]);
  });

  it('creates and posts nothing when run again', async () => {
    const opened = await openedRelease();
    const release = await opened.release();
    await tagShipped(opened.client, opened.config, release, OPTIONS);
    opened.github.writes.length = 0;

    const again = await tagShipped(opened.client, opened.config, release, OPTIONS);

    expect(again).toEqual([]);
    expect(opened.github.writes).toEqual([]);
    expect(tagged(opened)).toHaveLength(2);
  });

  it('Custom namespace', async () => {
    const opened = await openedRelease(
      CENTRAL.replace('release:\n', "release:\n  id: 'release/{version}'\n"),
    );

    await tagShipped(opened.client, opened.config, await opened.release(), OPTIONS);

    expect(releaseTagName(opened.config, '1.4.0')).toBe('release/1.4.0');
    expect(opened.github.tags['api']).toEqual({ 'release/1.4.0': SHAS['api'] });
  });

  it('Tag already on another SHA', async () => {
    const opened = await openedRelease();
    opened.github.tags['api'] = { 'rel/1.4.0': OTHER };

    const call = tagShipped(opened.client, opened.config, await opened.release(), OPTIONS);

    await expect(call).rejects.toThrow(TagConflictError);
    await expect(call).rejects.toThrow(new RegExp(`${OTHER}.*${SHAS['api']}`));
    expect(opened.github.tags).toEqual({ api: { 'rel/1.4.0': OTHER } });
    expect(tagged(opened)).toEqual([]);
  });

  it('records the tags made before a conflict', async () => {
    const opened = await openedRelease();
    opened.github.tags['worker'] = { 'rel/1.4.0': OTHER };

    const call = tagShipped(opened.client, opened.config, await opened.release(), OPTIONS);

    await expect(call).rejects.toThrow(TagConflictError);
    expect(tagged(opened)).toMatchObject([{ repo: 'api', sha: SHAS['api'] }]);
  });

  it('refuses to leave out a changed repo that mishka.yml no longer lists', async () => {
    const opened = await openedRelease();
    const release = await releaseWith(opened, {
      api: changed(DEF),
      retired: changed(OTHER),
    });

    await expect(tagShipped(opened.client, opened.config, release, OPTIONS)).rejects.toThrow(
      'retired',
    );
    expect(opened.github.writes).toEqual([]);
  });
});

describe('Release candidate tags', () => {
  /** Moves these repos' source branches, revises the manifest and tags the revision. */
  async function revise(opened: Opened, moved: Record<string, string>) {
    Object.assign(opened.github.heads, moved);
    const release = await opened.release();
    const { manifest } = await reviseManifest(opened.client, opened.config, release, OPTIONS);
    return tagRevision(opened.client, opened.config, release, manifest, OPTIONS);
  }

  it('RC tags enabled', async () => {
    // Opening tags revision 1.
    const opened = await openedRelease(RC);

    await revise(opened, { api: DEF });
    await revise(opened, { api: OTHER, worker: DEF });

    expect(opened.github.tags).toEqual({
      api: {
        'rel/1.4.0-rc.1': SHAS['api'],
        'rel/1.4.0-rc.2': DEF,
        'rel/1.4.0-rc.3': OTHER,
      },
      worker: {
        'rel/1.4.0-rc.1': SHAS['worker'],
        // It did not move in revision 2, and is part of that candidate all the same.
        'rel/1.4.0-rc.2': SHAS['worker'],
        'rel/1.4.0-rc.3': DEF,
      },
    });
    expect(tagged(opened)).toHaveLength(6);
  });

  it('does nothing when rc_tags is off', async () => {
    const opened = await openedRelease();

    const created = await revise(opened, { api: DEF });

    expect(created).toEqual([]);
    expect(opened.github.tags).toEqual({});
    expect(tagged(opened)).toEqual([]);
  });

  it('says to choose a new version when a candidate tag is stray', async () => {
    const opened = await openedRelease(RC);
    opened.github.tags['api']!['rel/1.4.0-rc.2'] = OTHER;

    const call = revise(opened, { api: DEF });

    await expect(call).rejects.toThrow(TagConflictError);
    await expect(call).rejects.toThrow('Choose a new version, or delete the stray tag on purpose');
    expect(opened.github.tags['api']!['rel/1.4.0-rc.2']).toBe(OTHER);
  });
});
