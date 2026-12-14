import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGitHubClient, GitHubApiError } from '../../src/index.js';
import { captureLogger } from '../helpers/capture-logger.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const TOKEN = 'ghs_REDACTED_TEST';
const VIEWER = 'query { viewer { login } }';
const DAY_MS = 24 * 60 * 60 * 1000;

const auth = { token: async () => TOKEN };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const { fetch, requests } = fakeFetch(...fixtures);
  const { logger, lines } = captureLogger();
  const client = await createGitHubClient({ auth, fetch, logger });
  return { client, requests, lines };
}

/** Runs the fake clock until the request settles; resolves with its value or its error. */
async function settle(request: Promise<unknown>): Promise<unknown> {
  let done = false;
  const outcome = request
    .catch((error: unknown) => error)
    .finally(() => {
      done = true;
    });
  while (!done) await vi.advanceTimersByTimeAsync(500);
  return outcome;
}

/** A recorded rate-limit response, moved so that the limit resets this far from now. */
function resettingIn(seconds: number, name = 'primary-rate-limit'): Fixture {
  const fixture = loadFixture(name);
  const reset = String(Date.now() / 1000 + seconds);
  return { ...fixture, headers: { ...fixture.headers, 'x-ratelimit-reset': reset } };
}

// The throttling plugin keeps its queues for the whole process, so the fake clock only ever
// moves forward: every test starts a day after the one before.
let clock = 1_800_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  clock += DAY_MS;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GitHub client', () => {
  it('REST and GraphQL share one client', async () => {
    const { client, requests } = await clientFor('rest-user', 'graphql-viewer');

    await settle(client.rest.users.getAuthenticated());
    await expect(settle(client.graphql(VIEWER))).resolves.toEqual({
      viewer: { login: 'octocat' },
    });

    expect(requests.map((request) => request.headers['authorization'])).toEqual([
      `token ${TOKEN}`,
      `token ${TOKEN}`,
    ]);
    expect(client.calls).toEqual({ rest: 1, graphql: 1 });
  });

  it('asks the auth strategy before each request, so tokens can rotate', async () => {
    const { fetch, requests } = fakeFetch('rest-user', 'rest-user');
    let issued = 0;
    const rotating = { token: async () => `ghs_REDACTED_${++issued}` };
    const client = await createGitHubClient({ auth: rotating, fetch });

    await settle(client.rest.users.getAuthenticated());
    await settle(client.rest.users.getAuthenticated());

    expect(requests.map((request) => request.headers['authorization'])).toEqual([
      'token ghs_REDACTED_2',
      'token ghs_REDACTED_3',
    ]);
  });

  it('reports GraphQL response errors as GitHub API errors', async () => {
    const { client } = await clientFor('graphql-not-found');

    const error = await settle(client.graphql(VIEWER));

    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ exitCode: 2 });
    expect((error as Error).message).toContain('Could not resolve to a Repository.');
  });

  it.each(['rest', 'graphql'] as const)(
    'reports a %s network failure as a GitHub API error without retrying',
    async (kind) => {
      const fetch = vi.fn(async () => {
        throw new TypeError('fetch failed');
      });
      const client = await createGitHubClient({ auth, fetch });

      const error = await settle(
        kind === 'rest' ? client.rest.users.getAuthenticated() : client.graphql(VIEWER),
      );

      expect(error).toBeInstanceOf(GitHubApiError);
      expect((error as Error).message).toContain('fetch failed');
      expect(fetch).toHaveBeenCalledOnce();
    },
  );
});

describe('Rate-limit handling', () => {
  it('Secondary rate limit', async () => {
    const { client, requests, lines } = await clientFor('secondary-rate-limit', 'rest-user');

    const response = client.rest.users.getAuthenticated();
    await vi.advanceTimersByTimeAsync(1999);
    expect(requests).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(settle(response)).resolves.toMatchObject({ status: 200 });

    expect(requests).toHaveLength(2);
    expect(lines).toContainEqual({
      level: 'warn',
      message: 'GitHub secondary rate limit on GET /user; waiting 2s',
    });
  });

  it('Secondary rate limit twice', async () => {
    const { client, requests } = await clientFor('secondary-rate-limit', 'secondary-rate-limit');

    const error = await settle(client.rest.users.getAuthenticated());

    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ exitCode: 2, status: 403, rateLimit: { kind: 'secondary' } });
    expect((error as Error).message).toContain('rate limit');
    expect(requests).toHaveLength(2);
  });

  it('Primary rate limit far from reset', async () => {
    const resetAt = new Date(Date.now() + 30 * 60 * 1000);
    const { client, requests } = await clientFor(resettingIn(30 * 60));
    const started = Date.now();

    const error = await settle(client.rest.users.getAuthenticated());

    expect(Date.now() - started).toBeLessThan(1000);
    expect(requests).toHaveLength(1);
    expect(error).toMatchObject({ exitCode: 2, rateLimit: { kind: 'primary', resetAt } });
    expect((error as Error).message).toContain(resetAt.toISOString());
  });

  it.each([
    [60, 2],
    [61, 1],
  ])('with a primary limit resetting in %i seconds, sends %i requests', async (away, sent) => {
    const { client, requests } = await clientFor(resettingIn(away), 'rest-user');

    await settle(client.rest.users.getAuthenticated());

    expect(requests).toHaveLength(sent);
  });

  it('fails a rate-limited GraphQL query with the reset time when it is far away', async () => {
    const resetAt = new Date(Date.now() + 30 * 60 * 1000);
    const { client, requests } = await clientFor(resettingIn(30 * 60, 'graphql-rate-limited'));

    const error = await settle(client.graphql(VIEWER));

    expect(error).toMatchObject({ exitCode: 2, rateLimit: { kind: 'primary', resetAt } });
    expect((error as Error).message).toContain(resetAt.toISOString());
    expect(requests).toHaveLength(1);
  });
});

describe('Call budget', () => {
  it('Call budget logging', async () => {
    const { client, lines } = await clientFor(
      'secondary-rate-limit',
      'rest-user',
      'graphql-viewer',
    );

    await settle(client.rest.users.getAuthenticated());
    await settle(client.graphql(VIEWER));
    client.reportCallBudget();

    expect(lines.filter((line) => line.level === 'debug')).toEqual([
      { level: 'debug', message: 'github calls: rest=2 graphql=1' },
    ]);
  });

  it('counts every page that paginate requests', async () => {
    const page = loadFixture('rest-user');
    let sent = 0;
    const fetch = vi.fn(async () => {
      sent += 1;
      const link = '<https://api.github.com/repos/o/r/pulls?page=2>; rel="next"';
      return new Response('[{"number":1}]', {
        headers: { ...page.headers, ...(sent === 1 ? { link } : {}) },
      });
    });
    const client = await createGitHubClient({ auth, fetch });

    const pulls = await settle(client.paginate(client.rest.pulls.list, { owner: 'o', repo: 'r' }));

    expect(pulls).toHaveLength(2);
    expect(client.calls).toEqual({ rest: 2, graphql: 0 });
  });
});

describe('Token secrecy', () => {
  it('Token kept out of logs', async () => {
    // The fixtures echo the token back, as a hostile or careless server could.
    const { client, lines } = await clientFor('bad-credentials', 'bad-credentials');

    const errors = [
      await settle(client.rest.users.getAuthenticated()),
      await settle(client.graphql(VIEWER)),
    ];
    client.reportCallBudget();

    expect(errors).toHaveLength(2);
    for (const error of errors) {
      expect(error).toBeInstanceOf(GitHubApiError);
      expect((error as Error).message).toContain('[REDACTED]');
    }
    const captured = [...lines, ...errors, client].map((value) => inspect(value, { depth: 8 }));
    expect(captured.join('\n')).not.toContain(TOKEN);
  });
});

describe('withSignal', () => {
  const comment = {
    owner: 'acme',
    repo: 'meta',
    issue_number: 1,
    body: 'hello',
  };

  it('refuses a write once the signal is aborted, and still reads', async () => {
    const { client, requests } = await clientFor(
      { status: 201, headers: { 'content-type': 'application/json' }, body: { id: 1 } },
      'graphql-viewer',
    );
    const controller = new AbortController();
    const bound = client.withSignal(controller.signal);

    await settle(bound.rest.issues.createComment(comment));
    expect(requests).toHaveLength(1);

    controller.abort(new Error('timed out'));
    expect(await settle(bound.rest.issues.createComment(comment))).toMatchObject({
      name: 'AbortError',
    });
    expect(await settle(bound.graphql('mutation { noop }'))).toMatchObject({
      name: 'AbortError',
    });
    expect(requests).toHaveLength(1);

    // A read is not a write, and the unbound client is not affected.
    await settle(bound.graphql(VIEWER));
    expect(requests).toHaveLength(2);
    expect(bound.calls).toEqual(client.calls);
  });
});
