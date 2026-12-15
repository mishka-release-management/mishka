/** Pull requests the sandbox opens, merges and closes. */
import type { GitHubClient } from '../github.js';
import { repoParams } from './params.js';

export interface PullSummary {
  number: number;
  /** The GraphQL ID, which Projects need. */
  nodeId: string;
  merged: boolean;
}

export async function listOpenPullNumbers(client: GitHubClient, repo: string): Promise<number[]> {
  const pulls = await client.paginate(client.rest.pulls.list, {
    ...repoParams(repo),
    state: 'open',
    per_page: 100,
  });
  return pulls.map(({ number }) => number);
}

/** The pull requests, open or not, that came from `branch` of the same repository. */
export async function findPullsByBranch(
  client: GitHubClient,
  { repo, branch }: { repo: string; branch: string },
): Promise<(PullSummary & { open: boolean })[]> {
  const { owner } = repoParams(repo);
  const pulls = await client.paginate(client.rest.pulls.list, {
    ...repoParams(repo),
    state: 'all',
    head: `${owner}:${branch}`,
    per_page: 100,
  });
  return pulls.map((pull) => ({
    number: pull.number,
    nodeId: pull.node_id,
    merged: pull.merged_at !== null,
    open: pull.state === 'open',
  }));
}

export async function createPull(
  client: GitHubClient,
  {
    repo,
    head,
    base,
    title,
    body,
  }: { repo: string; head: string; base: string; title: string; body: string },
): Promise<PullSummary> {
  const { data } = await client.rest.pulls.create({ ...repoParams(repo), head, base, title, body });
  return { number: data.number, nodeId: data.node_id, merged: false };
}

/** Merges with a merge commit, so that the pull request shows up between two refs. */
export async function mergePull(
  client: GitHubClient,
  { repo, number }: { repo: string; number: number },
): Promise<void> {
  await client.rest.pulls.merge({
    ...repoParams(repo),
    pull_number: number,
    merge_method: 'merge',
  });
}

export async function closePull(
  client: GitHubClient,
  { repo, number }: { repo: string; number: number },
): Promise<void> {
  await client.rest.pulls.update({ ...repoParams(repo), pull_number: number, state: 'closed' });
}
