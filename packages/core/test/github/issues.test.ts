import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as adapter from '../../src/github/adapters/issues.js';
import {
  addSubIssue,
  closeIssue,
  createGitHubClient,
  createIssue,
  getIssue,
  GitHubApiError,
  GitHubConflictError,
  listComments,
  listSubIssues,
  postComment,
  updateIssueBody,
} from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REPO = 'mishka-demo/demo-meta';
const API = `https://api.github.com/repos/${REPO}`;
const T1 = '2026-12-01T10:00:00Z';
const T2 = '2026-12-01T10:05:00Z';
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

/** A recorded response with some of its body's fields replaced. */
function changed(name: string, fields: object): Fixture {
  const fixture = loadFixture(name);
  return { ...fixture, body: { ...(fixture.body as object), ...fields } };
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

describe('Issues', () => {
  it('Create an issue with sub-issues', async () => {
    const children = [2, 3, 4];
    const child = (number: number) => changed('issues/get', { number, id: 9000 + number });
    const { client, calls, sent } = await clientFor(
      'issues/create',
      ...children.map((number) => changed('issues/create', { number, id: 9000 + number })),
      ...children.flatMap((number) => [child(number), 'issues/sub-issue-add']),
      'issues/sub-issues-list',
    );

    const parent = await settle(
      createIssue(client, {
        repo: REPO,
        title: 'Release 1.4.0',
        body: 'Release record',
        labels: ['release'],
      }),
    );
    const created = [];
    for (const name of ['api', 'web', 'worker']) {
      created.push(await settle(createIssue(client, { repo: REPO, title: name, body: '' })));
    }
    for (const { number } of created) {
      await settle(addSubIssue(client, { repo: REPO, parent: parent.number, child: number }));
    }
    const linked = await settle(listSubIssues(client, { repo: REPO, number: parent.number }));

    expect(parent).toEqual({
      number: 1,
      id: 9001,
      title: 'Release 1.4.0',
      body: 'Release record',
      updatedAt: T1,
      state: 'open',
      url: `https://github.com/${REPO}/issues/1`,
    });
    expect(sent[0]).toEqual({
      title: 'Release 1.4.0',
      body: 'Release record',
      labels: ['release'],
    });
    expect(calls().filter((call) => call.endsWith('/issues/1/sub_issues'))).toHaveLength(3);
    // GitHub is sent each child's ID, not its number.
    expect(sent.filter((body) => body && 'sub_issue_id' in (body as object))).toEqual(
      children.map((number) => ({ sub_issue_id: 9000 + number })),
    );
    expect(linked.map((issue) => issue.number)).toEqual(children);
  });

  it('Create an issue with sub-issues: linking one again succeeds', async () => {
    const { client, calls } = await clientFor(
      changed('issues/get', { number: 2, id: 9002 }),
      'issues/sub-issue-duplicate',
      'issues/sub-issues-list',
    );

    await expect(
      settle(addSubIssue(client, { repo: REPO, parent: 1, child: 2 })),
    ).resolves.toBeUndefined();

    expect(calls()).toEqual([
      `GET ${API}/issues/2`,
      `POST ${API}/issues/1/sub_issues`,
      `GET ${API}/issues/1/sub_issues?per_page=100`,
    ]);
  });

  it('reports a child that GitHub refuses to link to this parent', async () => {
    // Issue 42 is not in the parent's list, so it belongs to another parent.
    const { client } = await clientFor(
      'issues/get',
      'issues/sub-issue-duplicate',
      'issues/sub-issues-list',
    );

    const call = settle(addSubIssue(client, { repo: REPO, parent: 1, child: 42 }));

    await expect(call).rejects.toBeInstanceOf(GitHubApiError);
    await expect(call).rejects.toMatchObject({ status: 422 });
  });

  it('Update body with a guard', async () => {
    const { client, calls } = await clientFor(
      'issues/get',
      changed('issues/get', { updated_at: T2 }),
    );
    const { updatedAt } = await settle(getIssue(client, { repo: REPO, number: 42 }));

    const error = await settle(
      updateIssueBody(client, { repo: REPO, number: 42, body: 'New body', guard: updatedAt }),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubConflictError);
    expect(error).toMatchObject({ exitCode: 2, expectedUpdatedAt: T1, actualUpdatedAt: T2 });
    expect((error as Error).message).toContain(`${REPO}#42`);
    expect(calls()).toEqual([`GET ${API}/issues/42`, `GET ${API}/issues/42`]);
  });

  it('Update body with a current guard', async () => {
    const { client, calls, sent } = await clientFor('issues/get', 'issues/get', 'issues/update');
    const { updatedAt } = await settle(getIssue(client, { repo: REPO, number: 42 }));

    await expect(
      settle(
        updateIssueBody(client, { repo: REPO, number: 42, body: 'New body', guard: updatedAt }),
      ),
    ).resolves.toBe(T2);

    expect(calls().at(-1)).toBe(`PATCH ${API}/issues/42`);
    expect(sent.at(-1)).toEqual({ body: 'New body' });
  });

  it('Unchanged body is not written', async () => {
    const { client, calls } = await clientFor('issues/get');

    await expect(
      settle(updateIssueBody(client, { repo: REPO, number: 42, body: 'Old body', guard: T1 })),
    ).resolves.toBe(T1);

    expect(calls()).toEqual([`GET ${API}/issues/42`]);
  });

  it('A comment arrives between read and write', async () => {
    const { client, calls, sent } = await clientFor(
      'issues/get',
      changed('issues/get', { updated_at: T2 }),
      'issues/update',
    );
    const read = await settle(getIssue(client, { repo: REPO, number: 42 }));

    await expect(
      settle(
        updateIssueBody(client, {
          repo: REPO,
          number: 42,
          body: 'New body',
          guard: read.updatedAt,
          expectedBody: read.body,
        }),
      ),
    ).resolves.toBe(T2);

    expect(calls().at(-1)).toBe(`PATCH ${API}/issues/42`);
    expect(sent.at(-1)).toEqual({ body: 'New body' });
  });

  it('A tick in the same second', async () => {
    const { client, calls } = await clientFor(
      changed('issues/get', { body: '- [ ] Reviewed' }),
      changed('issues/get', { body: '- [x] Reviewed' }),
    );
    const read = await settle(getIssue(client, { repo: REPO, number: 42 }));

    const call = settle(
      updateIssueBody(client, {
        repo: REPO,
        number: 42,
        body: 'New body',
        guard: read.updatedAt,
        expectedBody: read.body,
      }),
    );

    await expect(call).rejects.toBeInstanceOf(GitHubConflictError);
    await expect(call).rejects.toMatchObject({ expectedUpdatedAt: T1, actualUpdatedAt: T1 });
    expect(calls()).toEqual([`GET ${API}/issues/42`, `GET ${API}/issues/42`]);
  });

  it('reads an issue without a body as an empty one', async () => {
    const { client } = await clientFor(changed('issues/get', { body: null, state: 'closed' }));

    await expect(settle(getIssue(client, { repo: REPO, number: 42 }))).resolves.toMatchObject({
      body: '',
      state: 'closed',
    });
  });

  it.each(['demo-meta', 'mishka-demo/demo-meta/extra', '/demo-meta'])(
    'refuses the repository name %s without sending anything',
    async (repo) => {
      const { client, calls } = await clientFor();

      await expect(getIssue(client, { repo, number: 1 })).rejects.toThrow('owner/name');
      expect(calls()).toEqual([]);
    },
  );
});

describe('Comments', () => {
  it('Post and list comments', async () => {
    const { client, calls, sent } = await clientFor(
      'issues/comment-create',
      'issues/comments-list',
    );
    const body = 'Release opened by @octocat';

    const posted = await settle(postComment(client, { repo: REPO, number: 42, body }));
    const comments = await settle(listComments(client, { repo: REPO, number: 42 }));

    expect(comments).toEqual([posted]);
    expect(posted).toEqual({
      id: 501,
      author: 'octocat',
      body,
      createdAt: '2026-12-01T11:00:00Z',
      updatedAt: '2026-12-01T11:00:00Z',
      url: `https://github.com/${REPO}/issues/42#issuecomment-501`,
    });
    expect(sent[0]).toEqual({ body });
    expect(calls()).toEqual([
      `POST ${API}/issues/42/comments`,
      `GET ${API}/issues/42/comments?per_page=100`,
    ]);
  });

  it('List more than 100 comments', async () => {
    const recorded = loadFixture('issues/comments-list');
    const [comment] = recorded.body as object[];
    const next = `${API}/issues/42/comments?per_page=100&page=2`;
    const page = (first: number, length: number, headers: Record<string, string> = {}) => ({
      ...recorded,
      headers: { ...recorded.headers, ...headers },
      body: Array.from({ length }, (_, index) => ({ ...comment, id: first + index })),
    });
    const { client, calls } = await clientFor(
      page(1, 100, { link: `<${next}>; rel="next"` }),
      page(101, 40),
    );

    const comments = await settle(listComments(client, { repo: REPO, number: 42 }));

    expect(comments.map(({ id }) => id)).toEqual(Array.from({ length: 140 }, (_, i) => i + 1));
    expect(calls()).toEqual([`GET ${API}/issues/42/comments?per_page=100`, `GET ${next}`]);
  });

  it('Comments cannot be edited', () => {
    // The whole surface of the adapter: adding to it has to be a deliberate change here.
    expect(Object.keys(adapter).sort()).toEqual([
      'addSubIssue',
      'closeIssue',
      'createIssue',
      'getIssue',
      'listComments',
      'listOpenIssues',
      'listSubIssues',
      'postComment',
      'updateIssueBody',
    ]);
  });
});

describe('closeIssue', () => {
  const closed = changed('issues/get', { state: 'closed', state_reason: 'not_planned' });

  it('closes an open issue with the reason', async () => {
    const { client, calls, sent } = await clientFor('issues/get', closed);

    const changedIt = await settle(
      closeIssue(client, { repo: REPO, number: 1, reason: 'not_planned' }),
    );

    expect(changedIt).toBe(true);
    expect(calls()).toEqual([`GET ${API}/issues/1`, `PATCH ${API}/issues/1`]);
    expect(sent[1]).toEqual({ state: 'closed', state_reason: 'not_planned' });
  });

  it('leaves an issue already closed with the reason alone', async () => {
    const { client, calls } = await clientFor(closed);

    const changedIt = await settle(
      closeIssue(client, { repo: REPO, number: 1, reason: 'not_planned' }),
    );

    expect(changedIt).toBe(false);
    expect(calls()).toEqual([`GET ${API}/issues/1`]);
  });
});
