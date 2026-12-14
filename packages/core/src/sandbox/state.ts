/** What exists in the organization now, read into one snapshot. Only GET requests are sent. */
import {
  getRepoWorkflowPermissions,
  type WorkflowPermissions,
} from '../github/adapters/actions-settings.js';
import { getFileText } from '../github/adapters/contents.js';
import { getCommitTree, listBranches, listTags, type Ref } from '../github/adapters/git-data.js';
import { listOpenIssueNumbers } from '../github/adapters/open-issues.js';
import {
  getOrganization,
  getOrgWorkflowPermissions,
  type Organization,
} from '../github/adapters/orgs.js';
import { listOrgProjects, type OrgProjects } from '../github/adapters/projects.js';
import { findPullsByBranch, listOpenPullNumbers } from '../github/adapters/pull-requests.js';
import {
  findRuleset,
  getRepoSummary,
  getTopics,
  listEnvironments,
  type RepoSummary,
  type Ruleset,
} from '../github/adapters/repo-settings.js';
import type { GitHubClient } from '../github/client.js';
import {
  branchBase,
  RULESET_NAME,
  SANDBOX_TOPIC,
  seededTrees,
  type RepoBlueprint,
  type SandboxBlueprint,
  type SeedBlueprint,
} from './blueprint.js';
import { NEW_ORG_URL, SandboxError } from './errors.js';

/** Where a branch stands against the seeded history. */
export type BranchStatus = 'base' | 'seeded' | 'moved';

export interface SeededPull {
  number: number;
  nodeId: string;
  merged: boolean;
  open: boolean;
}

export interface RepoState {
  blueprint: RepoBlueprint;
  fullName: string;
  summary: RepoSummary | undefined;
  topics: string[];
  branches: Ref[];
  /** Of the blueprint's branches that exist. */
  branchStatus: Record<string, BranchStatus>;
  /** The `rel/*` tags. */
  tags: string[];
  environments: string[];
  ruleset: Ruleset | undefined;
  workflowPermissions: WorkflowPermissions | undefined;
  openPulls: number[];
  openIssues: number[];
  /** By seed branch: whether the base branch lacks what the seed adds. */
  seedNeeded: Record<string, boolean>;
  /** By seed branch: the pull request from it, if there is one. */
  seededPulls: Record<string, SeededPull | undefined>;
}

export interface SandboxState {
  org: Organization;
  orgWorkflowPermissions: WorkflowPermissions;
  repos: RepoState[];
  projects: OrgProjects;
}

export const repoFullName = (org: string, repo: RepoBlueprint) => `${org}/${repo.name}`;

async function needsSeed(
  client: GitHubClient,
  fullName: string,
  seed: SeedBlueprint,
  branches: Ref[],
): Promise<boolean> {
  if (!branches.some(({ name }) => name === seed.base)) return true;
  const text = await getFileText(client, { repo: fullName, path: seed.needs.path, ref: seed.base });
  if (text === null) return true;
  return seed.needs.contains !== undefined && !text.includes(seed.needs.contains);
}

async function branchStatuses(
  client: GitHubClient,
  fullName: string,
  repo: RepoBlueprint,
  branches: Ref[],
): Promise<Record<string, BranchStatus>> {
  const status: Record<string, BranchStatus> = {};
  for (const branch of Object.keys(repo.branches)) {
    const head = branches.find(({ name }) => name === branch);
    if (!head) continue;
    const base = branchBase(repo, branch);
    if (head.sha === base.sha) {
      status[branch] = 'base';
      continue;
    }
    // A commit that GitHub wrote differently, or a merged seeded pull request, has the same tree.
    const tree = await getCommitTree(client, { repo: fullName, sha: head.sha });
    if (tree === base.tree) status[branch] = 'base';
    else status[branch] = tree && seededTrees(repo, branch).has(tree) ? 'seeded' : 'moved';
  }
  return status;
}

async function readRepo(
  client: GitHubClient,
  org: string,
  blueprint: RepoBlueprint,
  summary: RepoSummary,
  topics: string[],
): Promise<RepoState> {
  const fullName = repoFullName(org, blueprint);
  const [branches, tags, environments, ruleset, workflowPermissions, openPulls, openIssues] =
    await Promise.all([
      listBranches(client, fullName),
      listTags(client, { repo: fullName, prefix: 'rel/' }),
      listEnvironments(client, fullName),
      findRuleset(client, { repo: fullName, name: RULESET_NAME }),
      getRepoWorkflowPermissions(client, fullName),
      listOpenPullNumbers(client, fullName),
      listOpenIssueNumbers(client, fullName),
    ]);

  const seedNeeded: RepoState['seedNeeded'] = {};
  const seededPulls: RepoState['seededPulls'] = {};
  for (const seed of blueprint.seeds) {
    seedNeeded[seed.branch] = await needsSeed(client, fullName, seed, branches);
    const pulls = await findPullsByBranch(client, { repo: fullName, branch: seed.branch });
    // The newest, if there are several.
    seededPulls[seed.branch] = pulls.sort((a, b) => b.number - a.number)[0];
  }

  return {
    blueprint,
    fullName,
    summary,
    topics,
    branches,
    branchStatus: await branchStatuses(client, fullName, blueprint, branches),
    tags: tags.map(({ name }) => name),
    environments,
    ruleset,
    workflowPermissions,
    openPulls,
    openIssues,
    seedNeeded,
    seededPulls,
  };
}

const absent = (blueprint: RepoBlueprint, org: string): RepoState => ({
  blueprint,
  fullName: repoFullName(org, blueprint),
  summary: undefined,
  topics: [],
  branches: [],
  branchStatus: {},
  tags: [],
  environments: [],
  ruleset: undefined,
  workflowPermissions: undefined,
  openPulls: [],
  openIssues: [],
  seedNeeded: {},
  seededPulls: {},
});

/**
 * Reads the organization and the sandbox repos in it.
 *
 * @throws SandboxError when `org` is not an organization, or a repo with a sandbox name is not
 * the sandbox's.
 */
export async function readSandbox(
  client: GitHubClient,
  blueprint: SandboxBlueprint,
): Promise<SandboxState> {
  const { org } = blueprint;
  const organization = await getOrganization(client, org);
  if (organization?.type !== 'Organization') {
    throw new SandboxError(
      `"${org}" is not an organization on GitHub. Create an empty one first: ${NEW_ORG_URL}`,
    );
  }

  // Ownership first, so that nothing else is read from a repo that is not ours.
  const found = await Promise.all(
    blueprint.repos.map(async (repo) => {
      const summary = await getRepoSummary(client, repoFullName(org, repo));
      return {
        repo,
        summary,
        topics: summary ? await getTopics(client, repoFullName(org, repo)) : [],
      };
    }),
  );
  const foreign = found.filter(({ summary, topics }) => summary && !topics.includes(SANDBOX_TOPIC));
  if (foreign.length) {
    const names = foreign.map(({ summary }) => summary!.fullName).join(', ');
    throw new SandboxError(
      `${names} already exist${foreign.length === 1 ? 's' : ''} without the "${SANDBOX_TOPIC}" ` +
        `topic, so ${foreign.length === 1 ? 'it was' : 'they were'} not created by the sandbox. ` +
        'Nothing was written. Rename or delete the repository, or use another organization.',
    );
  }

  const [orgWorkflowPermissions, projects, repos] = await Promise.all([
    getOrgWorkflowPermissions(client, org),
    listOrgProjects(client, { org, statusField: blueprint.project.statusField }),
    Promise.all(
      found.map(({ repo, summary, topics }) =>
        summary ? readRepo(client, org, repo, summary, topics) : absent(repo, org),
      ),
    ),
  ]);
  return { org: organization, orgWorkflowPermissions, repos, projects };
}
