/**
 * The pull requests that brought the commits between two refs into a branch, and the commits
 * that no such pull request accounts for.
 */
import { noopLogger, type Logger } from '../../logger.js';
import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';
import { compareRefs, type ComparedCommit } from './compare.js';
import { repoParams } from './params.js';

export interface Pull {
  number: number;
  title: string;
  url: string;
  /** Login of the author, or null when the account no longer exists. */
  author: string | null;
  /** At most the first 50. */
  labels: string[];
  /** The commit the merge left on the branch, or null when GitHub no longer names one. */
  mergeSha: string | null;
  mergedAt: string;
}

export interface PullsBetween {
  /** Oldest merge first. */
  pulls: Pull[];
  /** Commits in the range that no pull request merged into the branch contains, oldest first. */
  unlinkedCommits: ComparedCommit[];
}

/** Commits looked up in one query. */
const BATCH_SIZE = 50;

interface PullNode {
  number: number;
  title: string;
  url: string;
  author: { login: string } | null;
  labels: { pageInfo: { hasNextPage: boolean }; nodes: { name: string }[] };
  mergeCommit: { oid: string } | null;
  mergedAt: string | null;
  baseRefName: string;
  merged: boolean;
}

interface CommitNode {
  associatedPullRequests: { nodes: PullNode[] };
}

interface Lookup {
  repository: Record<string, CommitNode | null>;
}

/** One query for a batch of commits, each under the alias `c<position>`. */
function lookupQuery(shas: string[]): string {
  const commits = shas.map(
    (sha, i) => `c${i}: object(oid: ${JSON.stringify(sha)}) { ...pullsOfCommit }`,
  );
  return `
    query ($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        ${commits.join('\n        ')}
      }
    }
    fragment pullsOfCommit on GitObject {
      ... on Commit {
        associatedPullRequests(first: 5) {
          nodes {
            number
            title
            url
            author { login }
            labels(first: 50) { pageInfo { hasNextPage } nodes { name } }
            mergeCommit { oid }
            mergedAt
            baseRefName
            merged
          }
        }
      }
    }
  `;
}

/** The pull requests of each commit in the batch, in the order the SHAs were given. */
async function lookUp(client: GitHubClient, repo: string, shas: string[]): Promise<PullNode[][]> {
  const { owner, repo: name } = repoParams(repo);
  const { repository } = await client.graphql<Lookup>(lookupQuery(shas), { owner, name });
  return shas.map((sha, i) => {
    const commit = repository[`c${i}`];
    // Calling it unlinked would be a guess, and leaving it out would hide it.
    if (!commit) throw new GitHubApiError(`GitHub did not find the commit ${sha} in ${repo}`);
    return commit.associatedPullRequests.nodes;
  });
}

function toPull(node: PullNode, mergedAt: string): Pull {
  return {
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login ?? null,
    labels: node.labels.nodes.map(({ name }) => name),
    mergeSha: node.mergeCommit?.oid ?? null,
    mergedAt,
  };
}

/**
 * Lists the pull requests merged into `branch` that contain a commit `head` has and `base` does
 * not, and the commits of that range that none of them contains. `repo` is written `owner/name`;
 * `base` and `head` are branches, tags or SHAs; `branch` is a branch name, normally the repo's
 * source branch. Squash, rebase and merge-commit merges are all recognised.
 *
 * @throws GitHubApiError when a ref is not found, or the whole answer cannot be read.
 */
export async function listPullsBetween(
  client: GitHubClient,
  { repo, base, head, branch }: { repo: string; base: string; head: string; branch: string },
  { logger = noopLogger }: { logger?: Logger } = {},
): Promise<PullsBetween> {
  const { commits } = await compareRefs(client, { repo, base, head });
  const pulls = new Map<number, Pull>();
  const unlinkedCommits: ComparedCommit[] = [];

  for (let start = 0; start < commits.length; start += BATCH_SIZE) {
    const batch = commits.slice(start, start + BATCH_SIZE);
    const found = await lookUp(
      client,
      repo,
      batch.map(({ sha }) => sha),
    );
    batch.forEach((commit, i) => {
      let linked = false;
      for (const node of found[i] ?? []) {
        if (!node.merged || node.mergedAt === null || node.baseRefName !== branch) continue;
        linked = true;
        if (pulls.has(node.number)) continue;
        if (node.labels.pageInfo.hasNextPage) {
          logger.debug(`${repo}#${node.number} has more than 50 labels; only 50 are listed`);
        }
        pulls.set(node.number, toPull(node, node.mergedAt));
      }
      if (!linked) unlinkedCommits.push(commit);
    });
  }

  return {
    pulls: [...pulls.values()].sort(
      (a, b) => a.mergedAt.localeCompare(b.mergedAt) || a.number - b.number,
    ),
    unlinkedCommits,
  };
}
