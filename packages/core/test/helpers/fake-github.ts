/**
 * A GitHub that remembers: the reads Mishka makes of two service repos, and a meta repo that
 * keeps the issues, comments, sub-issue links and body edit history written to it. No network.
 */
export const META = 'acme/demo-meta';
export const SHAS: Record<string, string> = {
  api: 'a'.repeat(40),
  worker: 'b'.repeat(40),
  'demo-web': 'e'.repeat(40),
  'demo-api': '9'.repeat(40),
};
/** The head of the meta repo's default branch. */
export const META_SHA = 'f'.repeat(40);
const BASE = 'c'.repeat(40);
const TREE = 'd'.repeat(40);

export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  comments: { author: string; body: string }[];
  subIssues: number[];
  /** Set once the issue is closed. */
  closed?: 'completed' | 'not_planned';
  /** Every saved version of the body and who saved it, newest first, as GraphQL lists them. */
  edits: { editor: string; body: string }[];
}

/** A run of a repo's deploy workflow; its job's `environment:` makes the deployment. */
export interface FakeRun {
  repo: string;
  id: number;
  sha: string;
  /** Null when the job declares no environment. */
  environment: string | null;
  status?: string;
  conclusion?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface FakeGitHubOptions {
  /** Each service repo's `.mishka.yml`, by repo name. */
  repoFiles?: Record<string, string>;
  /** Repos with nothing ahead of main. */
  unchanged?: string[];
  /**
   * Merged pull requests per repo, by title, numbered from 1; or in full. Read on each request, so
   * a test can push one that merges later.
   */
  pulls?: Record<string, (string | { number: number; title: string; mergedAt: string })[]>;
  /** The changed files of each repo's branch, by path. Read on each request too. */
  files?: Record<string, string[]>;
}

export function fakeGitHub({
  repoFiles = {},
  unchanged = [],
  pulls = {},
  files = {},
}: FakeGitHubOptions = {}) {
  const issues: FakeIssue[] = [];
  /** Every request that changes something, GraphQL mutations included, as `METHOD /path`. */
  const writes: string[] = [];
  /** Who writes are made as, which a test changes to act as the App's bot. */
  const writer = { login: 'octocat' };
  /** Set to make matching writes fail with a 500. */
  const failures: {
    when?: ((method: string, path: string, body: unknown) => boolean) | undefined;
  } = {};
  const heads: Record<string, string> = { ...SHAS };
  /** The commits each repo's compared SHA has that develop lacks, oldest first. */
  const missing: Record<string, string[]> = {};
  /**
   * The commits on each repo's main that develop lacks, oldest first. A merge commit that
   * changes nothing has no files.
   */
  const mainOnly: Record<string, { sha: string; files: string[] }[]> = {};
  const runs: FakeRun[] = [];
  /** Each service repo's tags, by repo name and then tag name. */
  const tags: Record<string, Record<string, string>> = {};
  /** The meta repo's default branch: its head, and the files of that commit. */
  const meta = {
    head: META_SHA,
    tree: [] as { path: string; mode: string; type: string; sha: string }[],
  };

  const save = (issue: FakeIssue, editor: string, body: string) => {
    if (body === issue.body) return;
    issue.body = body;
    issue.edits.unshift({ editor, body });
  };

  /** An edit a person makes in the browser, such as ticking a box. */
  const edit = (number: number, editor: string, change: (body: string) => string) => {
    const issue = issues[number - 1]!;
    save(issue, editor, change(issue.body));
  };

  const editHistory = (number: number) => ({
    data: {
      repository: {
        issue: {
          userContentEdits: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: issues[number - 1]!.edits.map(({ editor, body }) => ({
              editor: { login: editor },
              diff: body,
              deletedAt: null,
            })),
          },
        },
      },
    },
  });

  const issueJson = (issue: FakeIssue) => ({
    number: issue.number,
    id: 1000 + issue.number,
    title: issue.title,
    body: issue.body,
    updated_at: '2026-12-13T10:00:00Z',
    state: issue.closed ? 'closed' : 'open',
    state_reason: issue.closed ?? null,
    html_url: `https://github.com/${META}/issues/${issue.number}`,
  });

  const commit = (sha: string) => ({
    sha,
    commit: { message: 'change' },
    author: { login: 'ada' },
    parents: [{ sha: BASE }],
  });

  function compare(repo: string, basehead: string) {
    const [base, head = ''] = basehead.split('...');
    const beyondMain = head !== 'main' && !unchanged.includes(repo) ? [head] : [];
    const onMain = mainOnly[repo] ?? [];
    let shas = beyondMain;
    let changed = beyondMain.length ? (files[repo] ?? ['src/index.ts']) : [];
    if (base === 'develop' && head === 'main') {
      shas = onMain.map(({ sha }) => sha);
      changed = [...new Set(onMain.flatMap((made) => made.files))];
    } else if (base === 'develop') {
      shas = missing[repo] ?? [];
    }
    return {
      ahead_by: shas.length,
      behind_by: 0,
      merge_base_commit: { sha: BASE, commit: { tree: { sha: TREE } } },
      commits: shas.map(commit),
      files: changed.map((filename) => ({ filename, status: 'modified' })),
    };
  }

  function answer(method: string, url: URL, body: Record<string, unknown>): [number, unknown] {
    const path = decodeURIComponent(url.pathname);
    if (method === 'GET' && path === '/user') return [200, { login: 'octocat' }];
    if (path === '/graphql') {
      return [200, editHistory((body['variables'] as { number: number }).number)];
    }

    const [, , , repo = '', ...rest] = path.split('/');
    const route = rest.join('/');

    if (repo !== 'demo-meta') {
      const own = runs.filter((run) => run.repo === repo);
      const createdAt = (run: FakeRun) => run.createdAt ?? '2026-12-13T13:00:00Z';
      if (route.startsWith('actions/workflows/')) {
        const since = (url.searchParams.get('created') ?? '>=').slice(2);
        const listed = own
          .filter((run) => Date.parse(createdAt(run)) >= Date.parse(since))
          .map((run) => ({
            id: run.id,
            html_url: `https://github.com/acme/${repo}/actions/runs/${run.id}`,
            head_sha: run.sha,
            status: run.status ?? 'completed',
            conclusion: run.conclusion === undefined ? 'success' : run.conclusion,
            created_at: createdAt(run),
            updated_at: run.updatedAt ?? createdAt(run),
          }));
        return [200, { total_count: listed.length, workflow_runs: listed }];
      }
      // Each run with an environment has one deployment, with the run's ID.
      if (route === 'deployments') {
        const sha = url.searchParams.get('sha');
        return [200, own.filter((run) => run.sha === sha && run.environment !== null)];
      }
      if (route.startsWith('deployments/')) {
        const id = route.split('/')[1];
        return [200, [{ log_url: `https://github.com/acme/${repo}/actions/runs/${id}/job/1` }]];
      }
      if (route.startsWith('branches/')) return [200, { commit: { sha: heads[repo] } }];
      if (route.startsWith('compare/')) return [200, compare(repo, route.slice(8))];
      if (route === 'contents/.mishka.yml') {
        const text = repoFiles[repo];
        if (text === undefined) return [404, { message: 'Not Found' }];
        const content = Buffer.from(text).toString('base64');
        return [200, { type: 'file', encoding: 'base64', content }];
      }
      if (route.startsWith('git/matching-refs/')) return [200, []];
      if (route.startsWith('git/ref/tags/')) {
        const sha = tags[repo]?.[route.slice('git/ref/tags/'.length)];
        if (sha === undefined) return [404, { message: 'Not Found' }];
        return [200, { object: { type: 'commit', sha } }];
      }
      if (route === 'git/refs' && method === 'POST') {
        const name = (body['ref'] as string).slice('refs/tags/'.length);
        const own = (tags[repo] ??= {});
        if (own[name] !== undefined) return [422, { message: 'Reference already exists' }];
        own[name] = body['sha'] as string;
        return [201, { ref: body['ref'], object: { type: 'commit', sha: own[name] } }];
      }
      if (route === 'pulls') {
        return [
          200,
          (pulls[repo] ?? []).map((pull, index) => {
            const now = new Date().toISOString();
            const { number, title, mergedAt } =
              typeof pull === 'string' ? { number: index + 1, title: pull, mergedAt: now } : pull;
            return {
              number,
              title,
              html_url: `https://github.com/acme/${repo}/pull/${number}`,
              user: { login: 'ada' },
              labels: [],
              merge_commit_sha: BASE,
              merged_at: mergedAt,
              updated_at: mergedAt,
            };
          }),
        ];
      }
    }

    if (repo === 'demo-meta') {
      if (route === '') return [200, { default_branch: 'main' }];
      if (route === 'branches/main') return [200, { commit: { sha: meta.head } }];
      if (route === `git/trees/${meta.head}`) {
        return [200, { sha: meta.head, truncated: false, tree: meta.tree }];
      }
    }

    const [resource, number, child] = rest;
    if (repo === 'demo-meta' && resource === 'issues') {
      const issue = issues.find((other) => other.number === Number(number));
      if (number === undefined && method === 'GET') {
        const label = url.searchParams.get('labels') ?? '';
        // GitHub lists only open issues unless asked otherwise.
        const open = issues.filter((other) => !other.closed && other.labels.includes(label));
        return [200, open.map(issueJson)];
      }
      if (number === undefined && method === 'POST') {
        const created: FakeIssue = {
          number: issues.length + 1,
          title: body['title'] as string,
          body: body['body'] as string,
          labels: (body['labels'] as string[] | undefined) ?? [],
          comments: [],
          subIssues: [],
          edits: [{ editor: 'octocat', body: body['body'] as string }],
        };
        issues.push(created);
        return [201, issueJson(created)];
      }
      if (issue && child === undefined) {
        if (method === 'PATCH') {
          if (typeof body['body'] === 'string') save(issue, writer.login, body['body']);
          if (body['state'] === 'closed') {
            issue.closed = body['state_reason'] as NonNullable<FakeIssue['closed']>;
          }
        }
        return [200, issueJson(issue)];
      }
      if (issue && child === 'comments') {
        const json = (comment: FakeIssue['comments'][number], id: number) => ({
          id,
          user: { login: comment.author },
          body: comment.body,
          created_at: '2026-12-13T10:00:00Z',
          updated_at: '2026-12-13T10:00:00Z',
          html_url: `https://github.com/${META}/issues/${issue.number}#issuecomment-${id}`,
        });
        if (method === 'GET') return [200, issue.comments.map(json)];
        const comment = { author: writer.login, body: body['body'] as string };
        issue.comments.push(comment);
        return [201, json(comment, issue.comments.length)];
      }
      if (issue && child === 'sub_issues') {
        if (method === 'POST') {
          issue.subIssues.push((body['sub_issue_id'] as number) - 1000);
          return [201, issueJson(issue)];
        }
        return [200, issue.subIssues.map((sub) => issueJson(issues[sub - 1]!))];
      }
    }
    return [404, { message: `The fake has no ${method} ${path}` }];
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    let status: number;
    let json: unknown;
    // Every GraphQL request is a POST, but only a mutation changes anything.
    const writing =
      method !== 'GET' &&
      (url.pathname !== '/graphql' || /^\s*mutation\b/.test(body['query'] as string));
    if (writing && failures.when?.(method, url.pathname, body)) {
      [status, json] = [500, { message: 'Server Error' }];
    } else {
      if (writing) writes.push(`${method} ${url.pathname}`);
      [status, json] = answer(method, url, body);
    }
    const response = new Response(JSON.stringify(json), {
      status,
      headers: { 'content-type': 'application/json' },
    });
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  const titled = (title: string) => issues.filter((issue) => issue.title === title);

  return {
    fetch,
    issues,
    writes,
    writer,
    failures,
    heads,
    missing,
    mainOnly,
    runs,
    tags,
    meta,
    titled,
    edit,
  };
}
