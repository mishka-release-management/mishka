/**
 * The pull requests merged into a branch: those that brought the commits between two refs, with
 * the commits that no such pull request accounts for, or those merged since a moment.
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
  /** At most the first 20. */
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
/**
 * Pull requests read per page of a commit. A merge commit is also associated with every open
 * branch that has merged it in, so the one that brought it in can be on any page.
 */
const PULL_PAGE_SIZE = 25;
const LABEL_LIMIT = 20;
/** Closed pull requests read per REST page. */
const CLOSED_PAGE_SIZE = 100;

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

interface PullPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: PullNode[];
}

interface CommitNode {
  associatedPullRequests: PullPage;
}

interface Lookup {
  repository: Record<string, CommitNode | null>;
}

const PULL_FIELDS = `
  fragment pullFields on PullRequestConnection {
    pageInfo { hasNextPage endCursor }
    nodes {
      number
      title
      url
      author { login }
      labels(first: ${LABEL_LIMIT}) { pageInfo { hasNextPage } nodes { name } }
      mergeCommit { oid }
      mergedAt
      baseRefName
      merged
    }
  }
`;

/** Oldest merge first. */
const byMerge = (a: Pull, b: Pull) => a.mergedAt.localeCompare(b.mergedAt) || a.number - b.number;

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
        associatedPullRequests(first: ${PULL_PAGE_SIZE}) { ...pullFields }
      }
    }
    ${PULL_FIELDS}
  `;
}

/** The next page of one commit's pull requests. */
const NEXT_PAGE_QUERY = `
  query ($owner: String!, $name: String!, $oid: GitObjectID!, $cursor: String!) {
    repository(owner: $owner, name: $name) {
      c0: object(oid: $oid) {
        ... on Commit {
          associatedPullRequests(first: ${PULL_PAGE_SIZE}, after: $cursor) { ...pullFields }
        }
      }
    }
  }
  ${PULL_FIELDS}
`;

function pageOf(lookup: Lookup, alias: string, repo: string, sha: string): PullPage {
  const commit = lookup.repository[alias];
  // Calling it unlinked would be a guess, and leaving it out would hide it.
  if (!commit) throw new GitHubApiError(`GitHub did not find the commit ${sha} in ${repo}`);
  return commit.associatedPullRequests;
}

/** Every pull request of each commit in the batch, in the order the SHAs were given. */
async function lookUp(client: GitHubClient, repo: string, shas: string[]): Promise<PullNode[][]> {
  const { owner, repo: name } = repoParams(repo);
  const batch = await client.graphql<Lookup>(lookupQuery(shas), { owner, name });
  const found: PullNode[][] = [];
  for (const [i, sha] of shas.entries()) {
    let page = pageOf(batch, `c${i}`, repo, sha);
    const nodes = [...page.nodes];
    while (page.pageInfo.hasNextPage) {
      const next = await client.graphql<Lookup>(NEXT_PAGE_QUERY, {
        owner,
        name,
        oid: sha,
        cursor: page.pageInfo.endCursor,
      });
      page = pageOf(next, 'c0', repo, sha);
      nodes.push(...page.nodes);
    }
    found.push(nodes);
  }
  return found;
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
  const { commits } = await compareRefs(client, { repo, base, head }, { files: false });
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
          logger.debug(
            `${repo}#${node.number} has more than ${LABEL_LIMIT} labels; only ${LABEL_LIMIT} are listed`,
          );
        }
        pulls.set(node.number, toPull(node, node.mergedAt));
      }
      if (!linked) unlinkedCommits.push(commit);
    });
  }

  return { pulls: [...pulls.values()].sort(byMerge), unlinkedCommits };
}

/**
 * Lists the pull requests merged into `branch` at or after `since`, oldest merge first. It reads
 * closed pull requests newest update first and stops at the first page that reaches back past
 * `since`: a merge is an update, so no later page can hold one.
 *
 * @throws GitHubApiError when a page cannot be read.
 */
export async function listPullsMergedSince(
  client: GitHubClient,
  { repo, branch, since }: { repo: string; branch: string; since: Date },
): Promise<Pull[]> {
  const cutoff = since.getTime();
  const pulls = new Map<number, Pull>();
  const pages = client.paginate.iterator(client.rest.pulls.list, {
    ...repoParams(repo),
    state: 'closed',
    base: branch,
    sort: 'updated',
    direction: 'desc',
    per_page: CLOSED_PAGE_SIZE,
  });

  for await (const { data } of pages) {
    for (const pull of data) {
      if (pull.merged_at === null || Date.parse(pull.merged_at) < cutoff) continue;
      pulls.set(pull.number, {
        number: pull.number,
        title: pull.title,
        url: pull.html_url,
        author: pull.user?.login ?? null,
        labels: pull.labels.slice(0, LABEL_LIMIT).map(({ name }) => name),
        mergeSha: pull.merge_commit_sha,
        mergedAt: pull.merged_at,
      });
    }
    const oldest = data.at(-1);
    if (oldest && Date.parse(oldest.updated_at) < cutoff) break;
  }
  return [...pulls.values()].sort(byMerge);
}
