/* eslint-disable @typescript-eslint/no-explicit-any -- the bodies a fake GitHub gets are whatever the code under test sends */
/**
 * A GitHub that remembers what the sandbox command does to it: an organization with repos, their
 * git objects, refs, pull requests, issues, environments, rulesets and settings, and one org
 * Project. It answers through the client's `fetch` option, so no request leaves the machine, and
 * it records every request, so that a test can count the writes.
 */
import { createGitHubClient, type GitHubClient } from '../../src/index.js';
import { blobSha, commitSha, treeSha, type Signature } from '../../src/sandbox/git-objects.js';

export interface FakeOptions {
  /** The organization that exists; default `acme-sandbox`. */
  org?: string;
  /** `User` makes `org` a user account; `none` makes it not exist. */
  orgType?: 'Organization' | 'User' | 'none';
  login?: string;
  /** What `X-OAuth-Scopes` says. Undefined sends no header, as a fine-grained token gets. */
  scopes?: string[];
  /** The branch GitHub's auto-init makes. */
  initialBranch?: string;
  /** A force push to `main` is refused while its ruleset is active, whoever pushes. */
  blockForcePushToMain?: boolean;
  /** Editing a Project field's options fails. */
  failStatusOptions?: boolean;
  /** Turning a disabled ruleset back on fails. */
  failRulesetRestore?: boolean;
}

export interface RecordedRequest {
  method: string;
  path: string;
  /** The GraphQL query text, for `/graphql`. */
  query?: string;
  body: unknown;
  /** Whether it changes anything: not a GET, and not a GraphQL query. */
  write: boolean;
}

interface FakeCommit {
  sha: string;
  tree: string;
  parents: string[];
  message: string;
  author: Signature;
  committer: Signature;
  /** Blob SHAs by path. */
  files: Record<string, string>;
}

interface FakePull {
  number: number;
  nodeId: string;
  head: string;
  headSha: string;
  base: string;
  title: string;
  state: 'open' | 'closed';
  merged: boolean;
}

interface FakeIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  stateReason: string | null;
}

interface FakeRuleset {
  id: number;
  [key: string]: unknown;
}

export interface FakeRepo {
  id: number;
  nodeId: string;
  name: string;
  description: string;
  topics: string[];
  defaultBranch: string;
  blobs: Map<string, string>;
  /** Flat file lists by tree SHA. */
  trees: Map<string, Record<string, string>>;
  commits: Map<string, FakeCommit>;
  /** `heads/<branch>` and `tags/<tag>` to a commit. */
  refs: Map<string, string>;
  pulls: FakePull[];
  issues: FakeIssue[];
  environments: Set<string>;
  rulesets: FakeRuleset[];
  permissions: { default_workflow_permissions: string; can_approve_pull_request_reviews: boolean };
}

interface FakeProject {
  id: string;
  number: number;
  title: string;
  field: { id: string; options: { id: string; name: string }[] };
  repos: string[];
  items: { id: string; contentId: string; status: string | undefined }[];
}

interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

const ok = (body: unknown, status = 200): Reply => ({ status, body });
const notFound = (): Reply => ({ status: 404, body: { message: 'Not Found' } });
const invalid = (message: string): Reply => ({ status: 422, body: { message } });

export function fakeSandboxGitHub(options: FakeOptions = {}) {
  const org = options.org ?? 'acme-sandbox';
  const orgType = options.orgType ?? 'Organization';
  const login = options.login ?? 'octocat';
  const repos = new Map<string, FakeRepo>();
  const requests: RecordedRequest[] = [];
  const orgPermissions = {
    default_workflow_permissions: 'read',
    can_approve_pull_request_reviews: false,
  };
  let project: FakeProject | undefined;
  let ids = 100;
  let clock = Date.UTC(2026, 2, 1);

  const now = (): Signature => {
    clock += 1000;
    return {
      name: login,
      email: `${login}@users.noreply.github.com`,
      date: new Date(clock).toISOString(),
    };
  };

  const nextId = () => (ids += 1);

  function newRepo(name: string): FakeRepo {
    return {
      id: nextId(),
      nodeId: `R_${name}`,
      name,
      description: '',
      topics: [],
      defaultBranch: options.initialBranch ?? 'main',
      blobs: new Map(),
      trees: new Map(),
      commits: new Map(),
      refs: new Map(),
      pulls: [],
      issues: [],
      environments: new Set(),
      rulesets: [],
      permissions: {
        default_workflow_permissions: 'read',
        can_approve_pull_request_reviews: false,
      },
    };
  }

  function storeTree(repo: FakeRepo, files: Record<string, string>): string {
    const sha = treeSha(files);
    repo.trees.set(sha, files);
    return sha;
  }

  function storeCommit(
    repo: FakeRepo,
    input: {
      tree: string;
      parents: string[];
      message: string;
      author: Signature;
      committer: Signature;
    },
  ): FakeCommit {
    const sha = commitSha(input);
    const commit = { sha, ...input, files: repo.trees.get(input.tree) ?? {} };
    repo.commits.set(sha, commit);
    return commit;
  }

  function commitFiles(repo: FakeRepo, parent: string | undefined, text: Record<string, string>) {
    const files = { ...(parent ? repo.commits.get(parent)!.files : {}) };
    for (const [path, content] of Object.entries(text)) {
      const sha = blobSha(content);
      repo.blobs.set(sha, content);
      files[path] = sha;
    }
    return files;
  }

  function resolveRef(repo: FakeRepo, ref: string): string | undefined {
    return (
      repo.refs.get(`heads/${ref}`) ??
      repo.refs.get(`tags/${ref}`) ??
      (repo.commits.has(ref) ? ref : undefined)
    );
  }

  function textAt(repo: FakeRepo, ref: string): Record<string, string> | undefined {
    const sha = resolveRef(repo, ref);
    const commit = sha ? repo.commits.get(sha) : undefined;
    if (!commit) return undefined;
    return Object.fromEntries(
      Object.entries(commit.files).map(([path, blob]) => [path, repo.blobs.get(blob)!]),
    );
  }

  function isAncestor(repo: FakeRepo, ancestor: string, of: string): boolean {
    const seen = new Set<string>();
    const stack = [of];
    while (stack.length) {
      const sha = stack.pop()!;
      if (sha === ancestor) return true;
      if (seen.has(sha)) continue;
      seen.add(sha);
      stack.push(...(repo.commits.get(sha)?.parents ?? []));
    }
    return false;
  }

  function mergePull(repo: FakeRepo, pull: FakePull): void {
    const baseSha = repo.refs.get(`heads/${pull.base}`)!;
    const head = repo.commits.get(pull.headSha)!;
    const parent = repo.commits.get(head.parents[0]!)!;
    const files = { ...repo.commits.get(baseSha)!.files };
    for (const [path, blob] of Object.entries(head.files)) {
      if (parent.files[path] !== blob) files[path] = blob;
    }
    const signature = now();
    const merge = storeCommit(repo, {
      tree: storeTree(repo, files),
      parents: [baseSha, pull.headSha],
      message: `Merge pull request #${pull.number} from ${org}/${pull.head}\n\n${pull.title}\n`,
      author: signature,
      committer: signature,
    });
    repo.refs.set(`heads/${pull.base}`, merge.sha);
    pull.merged = true;
    pull.state = 'closed';
  }

  const repoJson = (repo: FakeRepo) => ({
    id: repo.id,
    node_id: repo.nodeId,
    name: repo.name,
    full_name: `${org}/${repo.name}`,
    private: false,
    description: repo.description,
    default_branch: repo.defaultBranch,
    permissions: { push: true, admin: true },
  });

  const pullJson = (pull: FakePull) => ({
    number: pull.number,
    node_id: pull.nodeId,
    state: pull.state,
    title: pull.title,
    merged_at: pull.merged ? '2026-03-01T00:00:00Z' : null,
    head: { ref: pull.head, label: `${org}:${pull.head}` },
    base: { ref: pull.base },
  });

  const rulesetEnforcement = (repo: FakeRepo) =>
    repo.rulesets.find((ruleset) => ruleset['name'] === 'mishka-sandbox: protect main')?.[
      'enforcement'
    ];

  type Handler = (match: string[], body: any, query: URLSearchParams) => Reply;
  const routes: [string, RegExp, Handler][] = [];
  const route = (method: string, pattern: string, handler: Handler) =>
    routes.push([method, new RegExp(`^${pattern}$`), handler]);

  /** A handler for a repo path: `/repos/<org>/<name>/...`. */
  const inRepo =
    (
      handler: (repo: FakeRepo, rest: string[], body: any, query: URLSearchParams) => Reply,
    ): Handler =>
    ([, name, ...rest], body, query) => {
      const repo = repos.get(name!);
      return repo ? handler(repo, rest as string[], body, query) : notFound();
    };
  const O = `/repos/${org}/([^/]+)`;

  route('GET', '/user', () => ({
    status: 200,
    body: { login, id: 1 },
    headers: options.scopes ? { 'x-oauth-scopes': options.scopes.join(', ') } : {},
  }));

  route('GET', `/orgs/([^/]+)`, ([, name]) =>
    orgType === 'none' || name!.toLowerCase() !== org.toLowerCase()
      ? notFound()
      : ok({ login: org, id: 5, type: orgType }),
  );
  route('GET', `/orgs/${org}/actions/permissions/workflow`, () => ok(orgPermissions));
  route('PUT', `/orgs/${org}/actions/permissions/workflow`, (_m, body) => {
    Object.assign(orgPermissions, body);
    return { status: 204 };
  });

  route('POST', `/orgs/${org}/repos`, (_m, body) => {
    if (repos.has(body.name)) return invalid('name already exists on this account');
    const repo = newRepo(body.name);
    repo.description = body.description ?? '';
    repos.set(repo.name, repo);
    if (body.auto_init) {
      const signature = now();
      const tree = storeTree(
        repo,
        commitFiles(repo, undefined, { 'README.md': `# ${repo.name}\n` }),
      );
      const commit = storeCommit(repo, {
        tree,
        parents: [],
        message: 'Initial commit',
        author: signature,
        committer: signature,
      });
      repo.refs.set(`heads/${repo.defaultBranch}`, commit.sha);
    }
    return ok(repoJson(repo), 201);
  });
  route(
    'GET',
    O,
    inRepo((repo) => ok(repoJson(repo))),
  );
  route(
    'PATCH',
    O,
    inRepo((repo, _r, body) => {
      if (body.default_branch) {
        if (!repo.refs.has(`heads/${body.default_branch}`)) return invalid('Branch not found');
        repo.defaultBranch = body.default_branch;
      }
      return ok(repoJson(repo));
    }),
  );
  route(
    'GET',
    `${O}/topics`,
    inRepo((repo) => ok({ names: repo.topics })),
  );
  route(
    'PUT',
    `${O}/topics`,
    inRepo((repo, _r, body) => {
      repo.topics = body.names;
      return ok({ names: repo.topics });
    }),
  );
  route(
    'GET',
    `${O}/branches`,
    inRepo((repo) =>
      ok(
        [...repo.refs]
          .filter(([ref]) => ref.startsWith('heads/'))
          .map(([ref, sha]) => ({ name: ref.slice(6), commit: { sha }, protected: false })),
      ),
    ),
  );

  route(
    'GET',
    `${O}/git/matching-refs/(.*)`,
    inRepo((repo, [prefix]) =>
      ok(
        [...repo.refs]
          .filter(([ref]) => ref.startsWith(prefix!))
          .map(([ref, sha]) => ({ ref: `refs/${ref}`, object: { type: 'commit', sha } })),
      ),
    ),
  );
  route(
    'GET',
    `${O}/git/ref/(.*)`,
    inRepo((repo, [ref]) => {
      const sha = repo.refs.get(ref!);
      return sha ? ok({ ref: `refs/${ref}`, object: { type: 'commit', sha } }) : notFound();
    }),
  );
  route(
    'POST',
    `${O}/git/refs`,
    inRepo((repo, _r, body) => {
      const ref = String(body.ref).replace(/^refs\//, '');
      if (repo.refs.has(ref)) return invalid('Reference already exists');
      if (!repo.commits.has(body.sha)) return invalid('Object does not exist');
      repo.refs.set(ref, body.sha);
      return ok({ ref: `refs/${ref}`, object: { sha: body.sha } }, 201);
    }),
  );
  route(
    'PATCH',
    `${O}/git/refs/(.*)`,
    inRepo((repo, [ref], body) => {
      const current = repo.refs.get(ref!);
      if (!current) return invalid('Reference does not exist');
      if (!repo.commits.has(body.sha)) return invalid('Object does not exist');
      const forward = isAncestor(repo, current, body.sha);
      if (!body.force && !forward) return invalid('Update is not a fast forward');
      if (
        options.blockForcePushToMain &&
        ref === 'heads/main' &&
        !forward &&
        rulesetEnforcement(repo) === 'active'
      ) {
        return { status: 403, body: { message: 'Cannot force-push to this branch' } };
      }
      repo.refs.set(ref!, body.sha);
      return ok({ ref: `refs/${ref}`, object: { sha: body.sha } });
    }),
  );
  route(
    'DELETE',
    `${O}/git/refs/(.*)`,
    inRepo((repo, [ref]) => {
      if (!repo.refs.delete(ref!)) return invalid('Reference does not exist');
      return { status: 204 };
    }),
  );
  route(
    'POST',
    `${O}/git/blobs`,
    inRepo((repo, _r, body) => {
      const sha = blobSha(body.content);
      repo.blobs.set(sha, body.content);
      return ok({ sha }, 201);
    }),
  );
  route(
    'POST',
    `${O}/git/trees`,
    inRepo((repo, _r, body) => {
      const files = { ...(body.base_tree ? repo.trees.get(body.base_tree) : {}) };
      for (const entry of body.tree) {
        if (!repo.blobs.has(entry.sha)) return invalid(`Tree entry ${entry.path} has no blob`);
        files[entry.path] = entry.sha;
      }
      return ok({ sha: storeTree(repo, files) }, 201);
    }),
  );
  route(
    'POST',
    `${O}/git/commits`,
    inRepo((repo, _r, body) => {
      if (!repo.trees.has(body.tree)) return invalid('Tree does not exist');
      if (body.parents.some((parent: string) => !repo.commits.has(parent)))
        return invalid('Parent does not exist');
      const author = body.author ?? now();
      const commit = storeCommit(repo, {
        tree: body.tree,
        parents: body.parents,
        message: body.message,
        author,
        committer: body.committer ?? author,
      });
      return ok({ sha: commit.sha }, 201);
    }),
  );
  route(
    'GET',
    `${O}/git/commits/([0-9a-f]+)`,
    inRepo((repo, [sha]) => {
      const commit = repo.commits.get(sha!);
      return commit
        ? ok({
            sha,
            tree: { sha: commit.tree },
            parents: commit.parents.map((parent) => ({ sha: parent })),
          })
        : notFound();
    }),
  );
  route(
    'GET',
    `${O}/contents/(.*)`,
    inRepo((repo, [path], _b, query) => {
      const files = textAt(repo, query.get('ref') ?? repo.defaultBranch);
      const text = files?.[path!];
      if (text === undefined) return notFound();
      return ok({
        type: 'file',
        encoding: 'base64',
        path,
        name: path!.split('/').pop(),
        content: Buffer.from(text).toString('base64'),
      });
    }),
  );

  route(
    'GET',
    `${O}/environments`,
    inRepo((repo) =>
      ok({
        total_count: repo.environments.size,
        environments: [...repo.environments].map((name) => ({ name })),
      }),
    ),
  );
  route(
    'PUT',
    `${O}/environments/([^/]+)`,
    inRepo((repo, [name]) => {
      repo.environments.add(name!);
      return ok({ name });
    }),
  );
  route(
    'GET',
    `${O}/rulesets`,
    inRepo((repo) => ok(repo.rulesets.map(({ id, name }) => ({ id, name })))),
  );
  route(
    'GET',
    `${O}/rulesets/(\\d+)`,
    inRepo((repo, [id]) => {
      const found = repo.rulesets.find((ruleset) => ruleset.id === Number(id));
      return found ? ok(found) : notFound();
    }),
  );
  route(
    'POST',
    `${O}/rulesets`,
    inRepo((repo, _r, body) => {
      const ruleset = { ...body, id: nextId(), source_type: 'Repository' };
      repo.rulesets.push(ruleset);
      return ok(ruleset, 201);
    }),
  );
  route(
    'PUT',
    `${O}/rulesets/(\\d+)`,
    inRepo((repo, [id], body) => {
      const found = repo.rulesets.find((ruleset) => ruleset.id === Number(id));
      if (!found) return notFound();
      const restoring = found['enforcement'] === 'disabled' && body['enforcement'] === 'active';
      if (options.failRulesetRestore && restoring) {
        return { status: 500, body: { message: 'Server Error' } };
      }
      Object.assign(found, body);
      return ok(found);
    }),
  );
  route(
    'GET',
    `${O}/actions/permissions/workflow`,
    inRepo((repo) => ok(repo.permissions)),
  );
  route(
    'PUT',
    `${O}/actions/permissions/workflow`,
    inRepo((repo, _r, body) => {
      Object.assign(repo.permissions, body);
      return { status: 204 };
    }),
  );

  route(
    'GET',
    `${O}/pulls`,
    inRepo((repo, _r, _b, query) => {
      const state = query.get('state') ?? 'open';
      const head = query.get('head');
      return ok(
        repo.pulls
          .filter((pull) => state === 'all' || pull.state === state)
          .filter((pull) => !head || head === `${org}:${pull.head}`)
          .map(pullJson),
      );
    }),
  );
  route(
    'POST',
    `${O}/pulls`,
    inRepo((repo, _r, body) => {
      const headSha = repo.refs.get(`heads/${body.head}`);
      if (!headSha || !repo.refs.has(`heads/${body.base}`))
        return invalid('Head or base does not exist');
      const number = nextId();
      const pull: FakePull = {
        number,
        nodeId: `PR_${repo.name}_${number}`,
        head: body.head,
        headSha,
        base: body.base,
        title: body.title,
        state: 'open',
        merged: false,
      };
      repo.pulls.push(pull);
      return ok(pullJson(pull), 201);
    }),
  );
  route(
    'PUT',
    `${O}/pulls/(\\d+)/merge`,
    inRepo((repo, [number], body) => {
      const pull = repo.pulls.find((candidate) => candidate.number === Number(number));
      if (!pull) return notFound();
      if (pull.state !== 'open')
        return { status: 405, body: { message: 'Pull Request is not mergeable' } };
      if (body.merge_method !== 'merge') return invalid('Only merge commits are used here');
      mergePull(repo, pull);
      return ok({ merged: true });
    }),
  );
  route(
    'PATCH',
    `${O}/pulls/(\\d+)`,
    inRepo((repo, [number], body) => {
      const pull = repo.pulls.find((candidate) => candidate.number === Number(number));
      if (!pull) return notFound();
      if (body.state) pull.state = body.state;
      return ok(pullJson(pull));
    }),
  );
  route(
    'GET',
    `${O}/issues`,
    inRepo((repo, _r, _b, query) => {
      const state = query.get('state') ?? 'open';
      const issues = repo.issues
        .filter((issue) => issue.state === state)
        .map(({ number, title }) => ({ number, title, state }));
      const pulls = repo.pulls
        .filter((pull) => pull.state === state)
        .map((pull) => ({ number: pull.number, title: pull.title, state, pull_request: {} }));
      return ok([...issues, ...pulls]);
    }),
  );
  route(
    'PATCH',
    `${O}/issues/(\\d+)`,
    inRepo((repo, [number], body) => {
      const issue = repo.issues.find((candidate) => candidate.number === Number(number));
      if (!issue) return notFound();
      issue.state = body.state ?? issue.state;
      issue.stateReason = body.state_reason ?? issue.stateReason;
      return ok({ number: issue.number, state: issue.state, state_reason: issue.stateReason });
    }),
  );

  // GraphQL, by operation name.
  const projectJson = (p: FakeProject) => ({
    id: p.id,
    number: p.number,
    title: p.title,
    closed: false,
    url: `https://github.com/orgs/${org}/projects/${p.number}`,
    field: { id: p.field.id, options: p.field.options },
    repositories: { nodes: p.repos.map((nameWithOwner) => ({ nameWithOwner })) },
    items: {
      nodes: p.items.map((item) => ({
        id: item.id,
        content: {
          id: item.contentId,
          // Pull request IDs here are PR_<repo>_<number>; anything else is from elsewhere.
          ...(/^PR_(.+)_\d+$/.test(item.contentId)
            ? {
                repository: { nameWithOwner: `${org}/${/^PR_(.+)_\d+$/.exec(item.contentId)![1]}` },
              }
            : {}),
        },
        fieldValueByName: item.status ? { name: item.status } : null,
      })),
    },
  });
  const graphql = (operation: string, variables: any): unknown => {
    switch (operation) {
      case 'SandboxListProjects':
        return {
          organization: {
            id: `O_${org}`,
            projectsV2: { nodes: project ? [projectJson(project)] : [] },
          },
        };
      case 'SandboxCreateProject': {
        const id = nextId();
        project = {
          id: `PVT_${id}`,
          number: 1,
          title: variables.title,
          field: {
            id: `PVTSSF_${id}`,
            options: ['Todo', 'In Progress', 'Done'].map((name) => ({
              id: `opt_${nextId()}`,
              name,
            })),
          },
          repos: [],
          items: [],
        };
        return { createProjectV2: { projectV2: projectJson(project) } };
      }
      case 'SandboxSetStatusOptions':
        if (options.failStatusOptions) throw new Error('Field options cannot be changed');
        project!.field.options = variables.options.map((option: { name: string }) => ({
          id: `opt_${nextId()}`,
          name: option.name,
        }));
        // New option IDs leave every item without a Status, as on GitHub.
        for (const item of project!.items) item.status = undefined;
        return { updateProjectV2Field: { projectV2Field: { options: project!.field.options } } };
      case 'SandboxLinkRepo': {
        const repo = [...repos.values()].find((candidate) => candidate.nodeId === variables.repoId);
        project!.repos.push(`${org}/${repo!.name}`);
        return { linkProjectV2ToRepository: { repository: { id: variables.repoId } } };
      }
      case 'SandboxDeleteItem': {
        project!.items = project!.items.filter(({ id }) => id !== variables.itemId);
        return { deleteProjectV2Item: { deletedItemId: variables.itemId } };
      }
      case 'SandboxAddItem': {
        // GitHub answers with the existing item when the content is on the Project already.
        const known = project!.items.find(({ contentId }) => contentId === variables.contentId);
        if (known) return { addProjectV2ItemById: { item: { id: known.id } } };
        const item = {
          id: `PVTI_${nextId()}`,
          contentId: variables.contentId,
          status: undefined as string | undefined,
        };
        project!.items.push(item);
        return { addProjectV2ItemById: { item: { id: item.id } } };
      }
      case 'SandboxSetItemStatus': {
        const item = project!.items.find((candidate) => candidate.id === variables.itemId)!;
        item.status = project!.field.options.find(
          (option) => option.id === variables.optionId,
        )?.name;
        return { updateProjectV2ItemFieldValue: { projectV2Item: { id: item.id } } };
      }
      default:
        throw new Error(`The fake has no GraphQL operation ${operation}`);
    }
  };

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const respond = (reply: Reply) => {
      const headers = { 'content-type': 'application/json; charset=utf-8', ...reply.headers };
      const response = new Response(
        reply.status === 204 ? null : JSON.stringify(reply.body ?? {}),
        { status: reply.status, headers },
      );
      // A real response knows its URL, which pagination reads.
      return Object.defineProperty(response, 'url', { value: String(input) });
    };

    if (path === '/graphql') {
      const query = String(body.query);
      requests.push({ method, path, query, body, write: /^\s*mutation\b/.test(query) });
      const operation = /(?:query|mutation)\s+(\w+)/.exec(query)![1]!;
      try {
        return respond(ok({ data: graphql(operation, body.variables) }));
      } catch (error) {
        return respond(ok({ data: null, errors: [{ message: (error as Error).message }] }));
      }
    }

    requests.push({ method, path, body, write: method !== 'GET' });
    for (const [routeMethod, pattern, handler] of routes) {
      const match = routeMethod === method ? pattern.exec(path) : null;
      if (match) return respond(handler([...match], body, url.searchParams));
    }
    throw new Error(`The fake has no route for ${method} ${path}`);
  };

  // What tests do to the world, as a person or a release would.
  const repoNamed = (name: string) => {
    const repo = repos.get(name);
    if (!repo) throw new Error(`No repo ${name}`);
    return repo;
  };

  return {
    org,
    fetch,
    requests,
    /** The requests that changed something. */
    writes: () => requests.filter(({ write }) => write),
    clearRequests: () => void requests.splice(0),
    /** A client that sends its requests here. */
    async client(): Promise<GitHubClient> {
      return createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        fetch,
        throttle: false,
      });
    },
    repos,
    orgPermissions,
    get project() {
      return project;
    },
    repo: repoNamed,
    /** The text of every file at a branch or tag. */
    files: (name: string, ref: string) => textAt(repoNamed(name), ref),
    /** Branch name to commit SHA. */
    branches: (name: string) =>
      Object.fromEntries(
        [...repoNamed(name).refs]
          .filter(([ref]) => ref.startsWith('heads/'))
          .map(([ref, sha]) => [ref.slice(6), sha]),
      ),
    tags: (name: string) =>
      [...repoNamed(name).refs.keys()]
        .filter((ref) => ref.startsWith('tags/'))
        .map((ref) => ref.slice(5)),
    /** A commit on a branch, as work moving on. */
    commit(name: string, branch: string, files: Record<string, string>, message = 'More work') {
      const repo = repoNamed(name);
      const parent = repo.refs.get(`heads/${branch}`);
      const signature = now();
      const tree = storeTree(repo, commitFiles(repo, parent, files));
      const commit = storeCommit(repo, {
        tree,
        parents: parent ? [parent] : [],
        message,
        author: signature,
        committer: signature,
      });
      repo.refs.set(`heads/${branch}`, commit.sha);
      return commit.sha;
    },
    tag(name: string, tag: string, branch: string) {
      const repo = repoNamed(name);
      repo.refs.set(`tags/${tag}`, repo.refs.get(`heads/${branch}`)!);
    },
    openIssue(name: string, title: string) {
      const repo = repoNamed(name);
      const issue: FakeIssue = { number: nextId(), title, state: 'open', stateReason: null };
      repo.issues.push(issue);
      return issue.number;
    },
    /** An open pull request from a new branch with one commit. */
    openPull(name: string, head: string, base: string, files: Record<string, string>) {
      const repo = repoNamed(name);
      const baseSha = repo.refs.get(`heads/${base}`)!;
      const signature = now();
      const tree = storeTree(repo, commitFiles(repo, baseSha, files));
      const commit = storeCommit(repo, {
        tree,
        parents: [baseSha],
        message: 'A change',
        author: signature,
        committer: signature,
      });
      repo.refs.set(`heads/${head}`, commit.sha);
      const number = nextId();
      repo.pulls.push({
        number,
        nodeId: `PR_${name}_${number}`,
        head,
        headSha: commit.sha,
        base,
        title: 'A change',
        state: 'open',
        merged: false,
      });
      return number;
    },
    /** A repo that someone else made, with the topics given. */
    foreignRepo(name: string, topics: string[] = []) {
      const repo = newRepo(name);
      repo.topics = topics;
      repos.set(name, repo);
    },
    issues: (name: string) => repoNamed(name).issues,
    pulls: (name: string) => repoNamed(name).pulls,
  };
}

export type FakeSandboxGitHub = ReturnType<typeof fakeSandboxGitHub>;
