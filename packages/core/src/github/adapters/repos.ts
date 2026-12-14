import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';
import { repoParams } from './params.js';

/** Every meta repo carries this topic, so one search lists them all. */
export const META_REPO_TOPIC = 'mishka-releases';

export interface NewRepo {
  org: string;
  name: string;
  private: boolean;
}

export interface EnsuredRepo {
  /** `owner/name`, as GitHub spells it. */
  fullName: string;
  /** False when the repository was already there and nothing was written. */
  created: boolean;
}

function explainCreateFailure(error: unknown, { org, name }: NewRepo): unknown {
  if (!(error instanceof GitHubApiError) || error.rateLimit) return error;
  if (error.status === 403) {
    return new GitHubApiError(
      `Cannot create ${org}/${name}: your token needs permission to create repositories in the "${org}" organization. ${error.message}`,
      { status: 403 },
    );
  }
  if (error.status === 404) {
    return new GitHubApiError(
      `Cannot create ${org}/${name}: "${org}" is not an organization your token can reach. ${error.message}`,
      { status: 404 },
    );
  }
  return error;
}

/** The SHA of the commit at the head of `branch` in `owner/name`. */
export async function getBranchHead(
  client: GitHubClient,
  { repo, branch }: { repo: string; branch: string },
): Promise<string> {
  try {
    const { data } = await client.rest.repos.getBranch({ ...repoParams(repo), branch });
    return data.commit.sha;
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 404) throw error;
    throw new GitHubApiError(
      `Branch "${branch}" was not found in ${repo}, or the repository is not accessible`,
      { status: 404 },
    );
  }
}

/** Creates the repository in the organization, unless it already exists. */
export async function createRepo(client: GitHubClient, repo: NewRepo): Promise<EnsuredRepo> {
  const { org, name } = repo;
  try {
    const { data } = await client.rest.repos.get({ owner: org, repo: name });
    return { fullName: data.full_name, created: false };
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 404) throw error;
  }

  try {
    const { data } = await client.rest.repos.createInOrg({ org, name, private: repo.private });
    return { fullName: data.full_name, created: true };
  } catch (error) {
    throw explainCreateFailure(error, repo);
  }
}

async function topicsOf(client: GitHubClient, repo: string) {
  const [owner = '', name = ''] = repo.split('/');
  const { data } = await client.rest.repos.getAllTopics({ owner, repo: name });
  return { owner, name, topics: data.names };
}

/** Whether `owner/name` has the topic. */
export async function hasTopic(
  client: GitHubClient,
  { repo, topic }: { repo: string; topic: string },
): Promise<boolean> {
  return (await topicsOf(client, repo)).topics.includes(topic);
}

/**
 * Adds a topic to `owner/name`, keeping the ones already there. Resolves to false, without
 * writing, when the repository has it already.
 */
export async function addTopic(
  client: GitHubClient,
  { repo, topic }: { repo: string; topic: string },
): Promise<boolean> {
  const { owner, name, topics } = await topicsOf(client, repo);
  if (topics.includes(topic)) return false;
  await client.rest.repos.replaceAllTopics({ owner, repo: name, names: [...topics, topic] });
  return true;
}
