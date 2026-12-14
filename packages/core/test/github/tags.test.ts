import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  createTag,
  GitHubApiError,
  latestReleaseTag,
  TagConflictError,
} from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REPO = 'acme/api';
const API = `https://api.github.com/repos/${REPO}`;
const TAG = 'rel/1.4.0';
const SHA = `def456${'0'.repeat(34)}`;
const OTHER_SHA = `abc123${'0'.repeat(34)}`;
const TAG_OBJECT_SHA = `7a9000${'0'.repeat(34)}`;
const DAY_MS = 24 * 60 * 60 * 1000;

const auth = { token: async () => 'ghs_REDACTED' };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const sent: unknown[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    sent.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
    return fake.fetch(input, init);
  };
  const client = await createGitHubClient({ auth, fetch });
  const calls = () => fake.requests.map(({ method, url }) => `${method} ${url}`);
  return { client, calls, sent };
}

/** Runs the fake clock until the call settles; the client spaces writes a second apart. */
async function settle<T>(call: Promise<T>): Promise<T> {
  let done = false;
  const outcome = call.finally(() => {
    done = true;
  });
  outcome.catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(500);
  return outcome;
}

// The throttling plugin keeps its queues for the whole process, so the fake clock only ever
// moves forward.
let clock = 1_800_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  clock += DAY_MS;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

const create = `POST ${API}/git/refs`;
const readRef = `GET ${API}/git/ref/tags%2Frel%2F1.4.0`;
const readTagObject = `GET ${API}/git/tags/${TAG_OBJECT_SHA}`;

describe('Tags', () => {
  it('Create a tag', async () => {
    const { client, calls, sent } = await clientFor('tags/create');

    const result = await settle(createTag(client, { repo: REPO, tag: TAG, sha: SHA }));

    expect(result).toEqual({ created: true });
    expect(calls()).toEqual([create]);
    expect(sent).toEqual([{ ref: `refs/tags/${TAG}`, sha: SHA }]);
  });

  it.each([
    ['lightweight', ['tags/ref-lightweight'], OTHER_SHA, [readRef]],
    ['annotated', ['tags/ref-annotated', 'tags/tag-object'], SHA, [readRef, readTagObject]],
  ])('Tag already exists (%s)', async (_kind, fixtures, existingSha, reads) => {
    const requestedSha = existingSha === SHA ? OTHER_SHA : SHA;
    const { client, calls } = await clientFor('tags/already-exists', ...fixtures);

    const call = settle(createTag(client, { repo: REPO, tag: TAG, sha: requestedSha }));

    await expect(call).rejects.toBeInstanceOf(TagConflictError);
    await expect(call).rejects.toMatchObject({ existingSha, requestedSha, tag: TAG, repo: REPO });
    await expect(call).rejects.toThrow(existingSha);
    await expect(call).rejects.toThrow(requestedSha);
    // No PATCH or DELETE: the only write attempted is the one GitHub refused.
    expect(calls()).toEqual([create, ...reads]);
  });

  it.each([
    ['lightweight', ['tags/ref-lightweight'], OTHER_SHA, [readRef]],
    ['annotated', ['tags/ref-annotated', 'tags/tag-object'], SHA, [readRef, readTagObject]],
  ])('Tag already on the same SHA (%s)', async (_kind, fixtures, sha, reads) => {
    const { client, calls } = await clientFor('tags/already-exists', ...fixtures);

    const result = await settle(createTag(client, { repo: REPO, tag: TAG, sha }));

    expect(result).toEqual({ created: false });
    expect(calls()).toEqual([create, ...reads]);
  });

  it('reports GitHub’s own error when it refuses a tag that does not exist', async () => {
    const { client } = await clientFor('tags/object-missing', 'tags/ref-not-found');

    const call = settle(createTag(client, { repo: REPO, tag: TAG, sha: SHA }));

    await expect(call).rejects.toBeInstanceOf(GitHubApiError);
    await expect(call).rejects.not.toBeInstanceOf(TagConflictError);
    await expect(call).rejects.toThrow('Object does not exist');
  });
});

describe('Latest release tag', () => {
  const list = `GET ${API}/git/matching-refs/tags%2Frel%2F?per_page=100`;
  const lookup = { repo: REPO, pattern: 'rel/{version}', before: '1.11.0' };
  const sha = (start: string) => start.padEnd(40, '0');

  /** A matching-refs answer holding these tags, each on a commit of its own. */
  function listing(...names: string[]): Fixture {
    const body = names.map((name, i) => ({
      ref: `refs/tags/${name}`,
      object: { type: 'commit', sha: sha(`a${i}`) },
    }));
    return { ...loadFixture('tags/matching-refs'), body };
  }

  it('Highest version wins', async () => {
    const { client, calls } = await clientFor('tags/matching-refs');

    const found = await settle(latestReleaseTag(client, lookup));

    expect(found).toEqual({ tag: 'rel/1.10.0', sha: sha('1100') });
    expect(calls()).toEqual([list]);
  });

  it('peels an annotated tag to its commit', async () => {
    const { client, calls } = await clientFor('tags/matching-refs-annotated', 'tags/tag-object');

    const found = await settle(latestReleaseTag(client, lookup));

    expect(found).toEqual({ tag: 'rel/1.4.0', sha: SHA });
    expect(calls()).toEqual([list, readTagObject]);
  });

  it('answers null when there are no tags', async () => {
    const { client } = await clientFor('tags/matching-refs-none');

    await expect(settle(latestReleaseTag(client, lookup))).resolves.toBeNull();
  });

  it.each([
    [
      'skips the version being released and later ones',
      ['1.3.0', '1.4.0', '2.0.0'],
      false,
      '1.3.0',
    ],
    ['skips prereleases', ['1.2.0', '1.3.0-rc.1'], false, '1.2.0'],
    [
      'takes a prerelease with rc_tags',
      ['1.2.0', '1.3.0-rc.2', '1.3.0-rc.10'],
      true,
      '1.3.0-rc.10',
    ],
    ['puts a final release above its candidates', ['1.3.0', '1.3.0-rc.2'], true, '1.3.0'],
    ['never takes a candidate of the version released', ['1.3.0', '1.4.0-rc.1'], true, '1.3.0'],
    ['ignores what is not a version', ['1.3.0', '1.3', 'v1.3.9', '1.03.9'], false, '1.3.0'],
  ])('%s', async (_name, versions, rcTags, expected) => {
    const { client } = await clientFor(listing(...versions.map((version) => `rel/${version}`)));

    const found = await settle(latestReleaseTag(client, { ...lookup, before: '1.4.0', rcTags }));

    expect(found?.tag).toBe(`rel/${expected}`);
  });

  it('matches the text on both sides of the version', async () => {
    const { client, calls } = await clientFor(listing('v1.2.0-final', 'v1.3.0', 'v1.1.0-final'));

    const found = await settle(
      latestReleaseTag(client, { ...lookup, pattern: 'v{version}-final' }),
    );

    expect(found?.tag).toBe('v1.2.0-final');
    expect(calls()).toEqual([`GET ${API}/git/matching-refs/tags%2Fv?per_page=100`]);
  });

  it.each([
    [{ pattern: 'release' }, 'release.id must contain {version} exactly once'],
    [{ before: 'next' }, 'Not a semantic version'],
  ])('refuses %o without a request', async (wrong, message) => {
    const { client, calls } = await clientFor();

    await expect(settle(latestReleaseTag(client, { ...lookup, ...wrong }))).rejects.toThrow(
      message,
    );
    expect(calls()).toEqual([]);
  });
});
