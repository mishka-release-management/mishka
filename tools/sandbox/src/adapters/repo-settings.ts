/** Creating a repository and the settings around it: topics, environments and rulesets. */
import type { GitHubClient } from '../github.js';
import { GitHubApiError } from '../github.js';
import { repoParams } from './params.js';

export interface RepoSummary {
  /** `owner/name`, as GitHub spells it. */
  fullName: string;
  /** The GraphQL ID, which Projects need. */
  nodeId: string;
  defaultBranch: string;
  private: boolean;
}

function summary(data: {
  full_name: string;
  node_id: string;
  default_branch: string;
  private: boolean;
}): RepoSummary {
  return {
    fullName: data.full_name,
    nodeId: data.node_id,
    defaultBranch: data.default_branch,
    private: data.private,
  };
}

/** The repository, or undefined when there is none or the token cannot see it. */
export async function getRepoSummary(
  client: GitHubClient,
  repo: string,
): Promise<RepoSummary | undefined> {
  try {
    const { data } = await client.rest.repos.get(repoParams(repo));
    return summary(data);
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return undefined;
    throw error;
  }
}

/**
 * Creates a public repository with a first commit. Auto-init is on because the Git Data API
 * cannot write to an empty repository.
 */
export async function createPublicRepo(
  client: GitHubClient,
  { org, name, description }: { org: string; name: string; description: string },
): Promise<RepoSummary> {
  const { data } = await client.rest.repos.createInOrg({
    org,
    name,
    description,
    private: false,
    auto_init: true,
    has_issues: true,
  });
  return summary(data);
}

export async function setDefaultBranch(
  client: GitHubClient,
  { repo, branch }: { repo: string; branch: string },
): Promise<void> {
  await client.rest.repos.update({ ...repoParams(repo), default_branch: branch });
}

export async function getTopics(client: GitHubClient, repo: string): Promise<string[]> {
  const { data } = await client.rest.repos.getAllTopics(repoParams(repo));
  return data.names;
}

/** Adds the topics that are missing, and keeps the others. False, with no write, when none was. */
export async function ensureTopics(
  client: GitHubClient,
  { repo, topics }: { repo: string; topics: string[] },
): Promise<boolean> {
  const present = await getTopics(client, repo);
  const missing = topics.filter((topic) => !present.includes(topic));
  if (!missing.length) return false;
  await client.rest.repos.replaceAllTopics({
    ...repoParams(repo),
    names: [...present, ...missing],
  });
  return true;
}

export async function listEnvironments(client: GitHubClient, repo: string): Promise<string[]> {
  // The paginator unwraps the `environments` list, which its types do not show.
  const environments = (await client.paginate(client.rest.repos.getAllEnvironments, {
    ...repoParams(repo),
    per_page: 100,
  })) as unknown as { name: string }[];
  return environments.map(({ name }) => name);
}

/** Creates the deployment environment if it is not there. The call is idempotent. */
export async function createEnvironment(
  client: GitHubClient,
  { repo, name }: { repo: string; name: string },
): Promise<void> {
  await client.rest.repos.createOrUpdateEnvironment({
    ...repoParams(repo),
    environment_name: name,
  });
}

/** The rule types of a ruleset, as `type`s, and who may bypass it. */
export interface RulesetSpec {
  name: string;
  target: 'branch';
  enforcement: 'active' | 'disabled' | 'evaluate';
  conditions: { ref_name: { include: string[]; exclude: string[] } };
  rules: { type: string; parameters?: Record<string, unknown> }[];
  bypass_actors: { actor_id: number; actor_type: 'RepositoryRole'; bypass_mode: 'always' }[];
}

export interface Ruleset extends RulesetSpec {
  id: number;
}

/** The ruleset of this name, in full, or undefined. */
export async function findRuleset(
  client: GitHubClient,
  { repo, name }: { repo: string; name: string },
): Promise<Ruleset | undefined> {
  const listed = await client.paginate(client.rest.repos.getRepoRulesets, {
    ...repoParams(repo),
    per_page: 100,
    includes_parents: false,
  });
  const found = listed.find((ruleset) => ruleset.name === name);
  if (!found) return undefined;
  const { data } = await client.rest.repos.getRepoRuleset({
    ...repoParams(repo),
    ruleset_id: found.id,
  });
  return data as unknown as Ruleset;
}

export async function createRuleset(
  client: GitHubClient,
  { repo, spec }: { repo: string; spec: RulesetSpec },
): Promise<void> {
  await client.rest.repos.createRepoRuleset({ ...repoParams(repo), ...spec } as Parameters<
    GitHubClient['rest']['repos']['createRepoRuleset']
  >[0]);
}

export async function updateRuleset(
  client: GitHubClient,
  { repo, id, spec }: { repo: string; id: number; spec: Partial<RulesetSpec> },
): Promise<void> {
  await client.rest.repos.updateRepoRuleset({
    ...repoParams(repo),
    ruleset_id: id,
    ...spec,
  } as Parameters<GitHubClient['rest']['repos']['updateRepoRuleset']>[0]);
}
