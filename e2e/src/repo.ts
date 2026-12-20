/** Changes to the sandbox's repos, made as the test user through the REST API. */
import type { GitHubClient } from '@mishka-release/core';
import { split } from './github.js';

export async function headOf(client: GitHubClient, repo: string, branch: string): Promise<string> {
  const { data } = await client.rest.repos.getBranch({ ...split(repo), branch });
  return data.commit.sha;
}

async function fileOn(client: GitHubClient, repo: string, path: string, ref: string) {
  try {
    const { data } = await client.rest.repos.getContent({ ...split(repo), path, ref });
    if (Array.isArray(data) || data.type !== 'file') throw new Error(`${path} is not a file`);
    return { text: Buffer.from(data.content, 'base64').toString('utf8'), sha: data.sha };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

/** Commits `change(old text)` to `path` on `branch` and returns the new commit's SHA. */
export async function commitFile(
  client: GitHubClient,
  repo: string,
  branch: string,
  path: string,
  change: (text: string) => string,
  message = `e2e: change ${path}`,
): Promise<string> {
  const file = await fileOn(client, repo, path, branch);
  const { data } = await client.rest.repos.createOrUpdateFileContents({
    ...split(repo),
    path,
    branch,
    message,
    content: Buffer.from(change(file?.text ?? '')).toString('base64'),
    ...(file ? { sha: file.sha } : {}),
  });
  return data.commit.sha!;
}

/** A commit that touches nothing a precheck looks at. */
export const pushCommit = (client: GitHubClient, repo: string, branch: string, note = 'e2e') =>
  commitFile(
    client,
    repo,
    branch,
    'E2E.md',
    (text) => `${text}${note} ${new Date().toISOString()}\n`,
  );

export async function readText(client: GitHubClient, repo: string, path: string, ref: string) {
  return (await fileOn(client, repo, path, ref))?.text ?? null;
}

export async function createBranch(client: GitHubClient, repo: string, name: string, from: string) {
  const sha = await headOf(client, repo, from);
  await client.rest.git.createRef({ ...split(repo), ref: `refs/heads/${name}`, sha });
  return sha;
}

/** Opens a pull request from `head` into `base` and merges it with a merge commit. */
export async function mergePull(
  client: GitHubClient,
  repo: string,
  head: string,
  base: string,
  title: string,
): Promise<{ number: number; sha: string }> {
  const { data: pull } = await client.rest.pulls.create({ ...split(repo), head, base, title });
  const { data } = await client.rest.pulls.merge({
    ...split(repo),
    pull_number: pull.number,
    merge_method: 'merge',
  });
  return { number: pull.number, sha: data.sha };
}

/** A change on a new branch, merged into `base` through a pull request. */
export async function changeThroughPull(
  client: GitHubClient,
  repo: string,
  base: string,
  title: string,
): Promise<{ number: number; sha: string }> {
  const branch = `e2e/${Date.now()}`;
  await createBranch(client, repo, branch, base);
  await pushCommit(client, repo, branch, title);
  return mergePull(client, repo, branch, base, title);
}

export async function tagSha(
  client: GitHubClient,
  repo: string,
  tag: string,
): Promise<string | null> {
  try {
    const { data } = await client.rest.git.getRef({ ...split(repo), ref: `tags/${tag}` });
    return data.object.sha;
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

export async function aheadBy(client: GitHubClient, repo: string, base: string, head: string) {
  const { data } = await client.rest.repos.compareCommitsWithBasehead({
    ...split(repo),
    basehead: `${base}...${head}`,
  });
  return data.ahead_by;
}
