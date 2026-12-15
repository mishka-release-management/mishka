/**
 * The sandbox as data: the repos, their files and histories, the seeded pull requests and the
 * Project. No network here, so a plan can be made, and tested, without GitHub.
 */
import { API_BRANCHES, API_COMMITS, API_SEEDS } from './files/api.js';
import { META_README, metaConfig } from './files/meta.js';
import { WEB_BRANCHES, WEB_COMMITS, WEB_SEEDS } from './files/web.js';
import { WORKER_BRANCHES, WORKER_COMMITS, WORKER_SEEDS } from './files/worker.js';
import { blobShas, commitSha, treeSha, type Signature } from './git-objects.js';
import type { CommitBlueprint, RepoBlueprint, SandboxBlueprint, SeedBlueprint } from './types.js';

/** Every Mishka meta repo carries this topic, so one search lists them all. */
const META_REPO_TOPIC = 'mishka-releases';

export type * from './types.js';

/** Marks every repo the sandbox owns. The command only ever writes to repos that have it. */
export const SANDBOX_TOPIC = 'mishka-sandbox';
/** Name of the ruleset on `main`. */
export const RULESET_NAME = 'mishka-sandbox: protect main';
export const SANDBOX_AUTHOR = { name: 'Mishka Sandbox', email: 'sandbox@mishka.invalid' } as const;

/** Repository admins, as a ruleset bypass actor. */
export const ADMIN_ROLE_ID = 5;

const MAIN = 'main';
const DEVELOP = 'develop';

const SERVICE_ENVIRONMENTS = ['uat', 'prod'];

function service(
  name: string,
  description: string,
  commits: CommitBlueprint[],
  branches: Record<string, number>,
  seeds: SeedBlueprint[],
): RepoBlueprint {
  return {
    name,
    description,
    topics: [SANDBOX_TOPIC],
    defaultBranch: DEVELOP,
    environments: SERVICE_ENVIRONMENTS,
    protectMain: true,
    commits,
    branches,
    seeds,
  };
}

/** The sandbox of `org`, whose releases `owner` runs. */
export function sandboxBlueprint({ org, owner }: { org: string; owner: string }): SandboxBlueprint {
  const meta: RepoBlueprint = {
    name: 'demo-meta',
    description: 'Mishka sandbox: the meta repo with mishka.yml and the release issues',
    topics: [SANDBOX_TOPIC, META_REPO_TOPIC],
    defaultBranch: MAIN,
    environments: [],
    protectMain: false,
    commits: [
      {
        message: 'Configure the sandbox release\n',
        date: '2026-02-16T09:00:00Z',
        files: { 'README.md': META_README, 'mishka.yml': metaConfig(org, owner) },
      },
    ],
    branches: { [MAIN]: 1 },
    seeds: [],
  };
  return {
    org,
    owner,
    repos: [
      meta,
      service(
        'demo-api',
        'Mishka sandbox: orders service (Node) with database migrations',
        API_COMMITS,
        API_BRANCHES,
        API_SEEDS,
      ),
      service(
        'demo-web',
        'Mishka sandbox: storefront (static site) with an .env.example',
        WEB_COMMITS,
        WEB_BRANCHES,
        WEB_SEEDS,
      ),
      service(
        'demo-worker',
        'Mishka sandbox: background worker (Python) with a hotfix on main',
        WORKER_COMMITS,
        WORKER_BRANCHES,
        WORKER_SEEDS,
      ),
    ],
    project: {
      title: 'Mishka sandbox',
      statusField: 'Status',
      statusOptions: ['Backlog', 'In progress', 'Ready for release', 'Released'],
      seededStatus: 'Ready for release',
    },
  };
}

/** A commit of a repo's chain, with the SHAs it has once written. */
export interface ResolvedCommit {
  sha: string;
  tree: string;
  parent: string | undefined;
  /** Every file at this commit, by path. */
  files: Record<string, string>;
  message: string;
  author: Signature;
}

const signature = (date: string): Signature => ({ ...SANDBOX_AUTHOR, date });

/** The SHAs of one commit on top of `parent`, whose files are `files`. */
export function resolveCommit(
  parent: ResolvedCommit | undefined,
  { message, date, files: changes }: Pick<CommitBlueprint, 'message' | 'date' | 'files'>,
): ResolvedCommit {
  const files = { ...parent?.files, ...changes };
  const tree = treeSha(blobShas(files));
  const author = signature(date);
  const sha = commitSha({
    tree,
    parents: parent ? [parent.sha] : [],
    author,
    committer: author,
    message,
  });
  return { sha, tree, parent: parent?.sha, files, message, author };
}

const histories = new WeakMap<RepoBlueprint, ResolvedCommit[]>();

/** The commits of the repo's chain, root first. Computed once. */
export function resolveHistory(repo: RepoBlueprint): ResolvedCommit[] {
  let history = histories.get(repo);
  if (!history) {
    history = [];
    for (const commit of repo.commits) history.push(resolveCommit(history.at(-1), commit));
    histories.set(repo, history);
  }
  return history;
}

/** The commit a branch holds in the seeded history, before any pull request is merged. */
export function branchBase(repo: RepoBlueprint, branch: string): ResolvedCommit {
  const count = repo.branches[branch];
  const commit = count === undefined ? undefined : resolveHistory(repo)[count - 1];
  if (!commit) throw new Error(`${repo.name} has no branch "${branch}" in the blueprint`);
  return commit;
}

/** The commit that a seeded pull request carries, on top of its base branch's base commit. */
export function seedCommit(repo: RepoBlueprint, seed: SeedBlueprint): ResolvedCommit {
  return resolveCommit(branchBase(repo, seed.base), seed);
}

/**
 * The trees a branch may hold and still be as seeded: its base commit's, or that with the
 * seeded pull requests merged into it.
 */
export function seededTrees(repo: RepoBlueprint, branch: string): Set<string> {
  const trees = new Set([branchBase(repo, branch).tree]);
  const merged = repo.seeds.filter((seed) => seed.base === branch);
  let files = branchBase(repo, branch).files;
  for (const seed of merged) {
    files = { ...files, ...seed.files };
    trees.add(treeSha(blobShas(files)));
  }
  return trees;
}
