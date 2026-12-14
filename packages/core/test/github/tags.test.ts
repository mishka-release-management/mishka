import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  createTag,
  GitHubApiError,
  TagConflictError,
} from '../../src/index.js';
import { fakeFetch, type Fixture } from '../helpers/fake-fetch.js';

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
