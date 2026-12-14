/** The Git Data API: blobs, trees, commits and refs. */
import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';
import type { Signature } from '../../sandbox/git-objects.js';
import { repoParams } from './params.js';

export async function createBlob(
  client: GitHubClient,
  { repo, content }: { repo: string; content: string },
): Promise<string> {
  const { data } = await client.rest.git.createBlob({
    ...repoParams(repo),
    content,
    encoding: 'utf-8',
  });
  return data.sha;
}

/** A tree of files from blobs that exist: the whole tree, or changes to `baseTree`. */
export async function createTree(
  client: GitHubClient,
  {
    repo,
    blobs,
    baseTree,
  }: { repo: string; blobs: Readonly<Record<string, string>>; baseTree?: string },
): Promise<string> {
  const { data } = await client.rest.git.createTree({
    ...repoParams(repo),
    ...(baseTree ? { base_tree: baseTree } : {}),
    tree: Object.entries(blobs).map(([path, sha]) => ({
      path,
      mode: '100644' as const,
      type: 'blob' as const,
      sha,
    })),
  });
  return data.sha;
}

const toGitDate = (signature: Signature) => ({
  name: signature.name,
  email: signature.email,
  date: signature.date,
});

/** A commit with the author, committer and dates given, so that its SHA can be known ahead. */
export async function createCommit(
  client: GitHubClient,
  {
    repo,
    tree,
    parents,
    message,
    author,
    committer,
  }: {
    repo: string;
    tree: string;
    parents: string[];
    message: string;
    author: Signature;
    committer: Signature;
  },
): Promise<string> {
  const { data } = await client.rest.git.createCommit({
    ...repoParams(repo),
    message,
    tree,
    parents,
    author: toGitDate(author),
    committer: toGitDate(committer),
  });
  return data.sha;
}

/** The tree of a commit, or undefined when there is no such commit. */
export async function getCommitTree(
  client: GitHubClient,
  { repo, sha }: { repo: string; sha: string },
): Promise<string | undefined> {
  try {
    const { data } = await client.rest.git.getCommit({ ...repoParams(repo), commit_sha: sha });
    return data.tree.sha;
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return undefined;
    throw error;
  }
}

export interface Ref {
  /** The branch or tag name, without `refs/heads/` or `refs/tags/`. */
  name: string;
  sha: string;
}

export async function listBranches(client: GitHubClient, repo: string): Promise<Ref[]> {
  const branches = await client.paginate(client.rest.repos.listBranches, {
    ...repoParams(repo),
    per_page: 100,
  });
  return branches.map(({ name, commit }) => ({ name, sha: commit.sha }));
}

/** The tags whose names start with `prefix`. */
export async function listTags(
  client: GitHubClient,
  { repo, prefix }: { repo: string; prefix: string },
): Promise<Ref[]> {
  const refs = await client.paginate(client.rest.git.listMatchingRefs, {
    ...repoParams(repo),
    ref: `tags/${prefix}`,
    per_page: 100,
  });
  return refs.map(({ ref, object }) => ({
    name: ref.slice('refs/tags/'.length),
    sha: object.sha,
  }));
}

/** The commit at the head of the branch. */
export async function getBranchSha(
  client: GitHubClient,
  { repo, branch }: { repo: string; branch: string },
): Promise<string> {
  const { data } = await client.rest.git.getRef({ ...repoParams(repo), ref: `heads/${branch}` });
  return data.object.sha;
}

/**
 * Points the branch at `sha`, creating it or moving it, by force. Nothing is written when it is
 * there already.
 */
export async function setBranch(
  client: GitHubClient,
  { repo, branch, sha }: { repo: string; branch: string; sha: string },
): Promise<'created' | 'updated' | 'unchanged'> {
  let current: string | undefined;
  try {
    const { data } = await client.rest.git.getRef({ ...repoParams(repo), ref: `heads/${branch}` });
    current = data.object.sha;
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 404) throw error;
  }
  if (current === sha) return 'unchanged';
  if (current === undefined) {
    await client.rest.git.createRef({ ...repoParams(repo), ref: `refs/heads/${branch}`, sha });
    return 'created';
  }
  await client.rest.git.updateRef({
    ...repoParams(repo),
    ref: `heads/${branch}`,
    sha,
    force: true,
  });
  return 'updated';
}

async function deleteRef(client: GitHubClient, repo: string, ref: string): Promise<void> {
  try {
    await client.rest.git.deleteRef({ ...repoParams(repo), ref });
  } catch (error) {
    // Gone already: the aim is met.
    if (!(error instanceof GitHubApiError) || error.status !== 404) throw error;
  }
}

export const deleteBranch = (client: GitHubClient, repo: string, branch: string) =>
  deleteRef(client, repo, `heads/${branch}`);

export const deleteTag = (client: GitHubClient, repo: string, tag: string) =>
  deleteRef(client, repo, `tags/${tag}`);
