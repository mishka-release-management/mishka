import { describe, expect, it } from 'vitest';
import { cancelRelease, closeRelease, type CancelOptions } from '../../src/index.js';
import { SHAS } from '../helpers/fake-github.js';
import { NOW, openedRelease, type Opened } from '../helpers/releases.js';

const REASON = 'Blocking bug in payments';
const NOT_PLANNED = ['not_planned', 'not_planned', 'not_planned', 'not_planned'];

const cancel = async ({ client, config, release }: Opened, options: Partial<CancelOptions> = {}) =>
  cancelRelease(client, config, await release(), {
    reason: REASON,
    at: NOW,
    actor: 'octocat',
    ...options,
  });

const closedIssues = ({ github }: Opened) => github.issues.map(({ closed }) => closed);

describe('cancelRelease', () => {
  it('Cancel', async () => {
    const opened = await openedRelease();

    const cancelled = await cancel(opened);

    expect(opened.github.tags).toEqual({});
    expect(opened.eventsOfType('release.cancelled')).toEqual([
      {
        v: 1,
        type: 'release.cancelled',
        version: '1.4.0',
        reason: REASON,
        at: NOW,
        actor: 'octocat',
      },
    ]);
    expect(closedIssues(opened)).toEqual(NOT_PLANNED);
    expect(cancelled).toMatchObject({ reason: REASON, issue: { number: 1 } });
    expect(opened.github.writes.at(-1)).toBe('PATCH /repos/acme/demo-meta/issues/1');
  });

  it('refuses a closed release', async () => {
    const opened = await openedRelease();
    opened.comment({
      v: 1,
      type: 'release.closed',
      version: '1.4.0',
      tags: [],
      at: NOW,
      actor: 'octocat',
    });

    await expect(cancel(opened)).rejects.toThrow('already closed');
    expect(opened.github.writes).toEqual([]);
  });

  const tagged = 'release tags already exist; finish with mishka close';

  it('Cancel after tagging', async () => {
    const opened = await openedRelease();
    opened.comment({
      v: 1,
      type: 'tag.created',
      repo: 'api',
      tag: 'rel/1.4.0',
      sha: SHAS['api']!,
      at: NOW,
      actor: 'octocat',
    });

    await expect(cancel(opened)).rejects.toThrow(tagged);
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses for a tag whose tag.created was never posted', async () => {
    const opened = await openedRelease();
    opened.github.tags['worker'] = { 'rel/1.4.0': SHAS['worker']! };

    await expect(cancel(opened)).rejects.toThrow(tagged);
    expect(opened.github.writes).toEqual([]);
  });

  it('is not blocked by a stray tag on a commit the release never held', async () => {
    const opened = await openedRelease();
    opened.github.tags['api'] = { 'rel/1.4.0': 'e'.repeat(40) };

    await cancel(opened);

    expect(closedIssues(opened)).toEqual(NOT_PLANNED);
  });

  it('keeps the first reason and posts it once when run again', async () => {
    const opened = await openedRelease();
    let failed = false;
    opened.github.failures.when = (method) => {
      if (failed || method !== 'PATCH') return false;
      failed = true;
      return true;
    };
    await expect(cancel(opened)).rejects.toMatchObject({
      name: 'CloseFailedError',
      operation: 'close-sub-issues',
      exitCode: 2,
    });

    const cancelled = await cancel(opened, { reason: 'another' });

    expect(cancelled.reason).toBe(REASON);
    expect(opened.eventsOfType('release.cancelled')).toHaveLength(1);
    expect(closedIssues(opened)).toEqual(NOT_PLANNED);
  });

  it('closes a sub-issue that open made but did not link', async () => {
    const opened = await openedRelease();
    opened.parent.subIssues.pop();

    await cancel(opened);

    expect(closedIssues(opened)).toEqual(NOT_PLANNED);
  });

  it('keeps the reason from closing the header, mentioning anyone or leaking a token', async () => {
    const opened = await openedRelease();
    const token = `ghp_${'a'.repeat(36)}`;

    const cancelled = await cancel(opened, { reason: `--> <!-- ask @ada ${token}` });

    const body = opened.parent.comments.at(-1)!.body;
    expect(body.split('\n')[0]).not.toContain('<!-- ask');
    expect(body.split('\n')[1]).toContain('\\<\\!-- ask @&#8205;ada');
    expect(body).not.toContain(token);
    expect(cancelled.reason).not.toContain(token);
  });

  it.each([
    [{ reason: '  ' }, 'needs a reason'],
    [{ reason: 'x'.repeat(1001) }, 'longer than 1000 characters'],
    [{ actor: 'mallory' }, 'not a release owner'],
  ])('writes nothing for %o', async (options, message) => {
    const opened = await openedRelease();

    await expect(cancel(opened, options)).rejects.toThrow(message);
    expect(opened.github.writes).toEqual([]);
  });

  it('stops close from tagging a cancelled release', async () => {
    const opened = await openedRelease();
    opened.comment({
      v: 1,
      type: 'release.cancelled',
      version: '1.4.0',
      reason: REASON,
      at: NOW,
      actor: 'octocat',
    });

    const failed = closeRelease(opened.client, opened.config, await opened.release(), {
      at: NOW,
      actor: 'octocat',
    });

    await expect(failed).rejects.toThrow('was cancelled');
    expect(opened.github.writes).toEqual([]);
  });
});
