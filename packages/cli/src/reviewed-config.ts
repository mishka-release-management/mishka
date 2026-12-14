/**
 * Release commands run the commands in `mishka.yml`, and the scripts beside it, on this machine.
 * Only the meta repo's default branch on GitHub has been reviewed, so the checkout must match it.
 */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  getBranchHead,
  getDefaultBranch,
  listTree,
  runGit,
  type GitHubClient,
  type TreeEntry,
} from '@mishka/core';
import { Option } from 'commander';
import type { CliContext } from './context.js';
import { UsageError } from './errors.js';
import { printableLine } from './output.js';

export const allowUnreviewedConfig = () =>
  new Option(
    '--allow-unreviewed-config',
    'run even if the checkout differs from the default branch, and note it in the events',
  );

export interface ReviewedConfigOptions {
  /** Warn and carry on, noting it in every comment the returned client posts. */
  allowUnreviewedConfig?: boolean;
  /** Only warn, for a command that runs no hook and posts nothing. */
  warnOnly?: boolean | undefined;
}

interface Head {
  sha: string;
  /** Undefined when HEAD is detached. */
  branch: string | undefined;
}

// Only `rev-parse` and `symbolic-ref`: a checkout's config can make commands such as `status`
// run programs (fsmonitor, filters), and these two read nothing but refs.
async function readHead(directory: string): Promise<Head | undefined> {
  try {
    const sha = (await runGit(['rev-parse', '--verify', 'HEAD'], directory)).trim();
    const ref = await runGit(['symbolic-ref', '--quiet', 'HEAD'], directory).catch(() => '');
    return { sha, branch: ref.trim().replace(/^refs\/heads\//, '') || undefined };
  } catch {
    // Not a git repository, no commit yet, or no git at all.
    return undefined;
  }
}

/** The SHA git gives a file with this content. */
const blobSha = (content: Buffer) =>
  createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');

/**
 * Whether the file on disk is the one GitHub has. The bytes are compared here rather than by
 * `git status`, which can be told to overlook an edit (assume-unchanged, filters).
 */
async function matches(directory: string, { path, mode, sha }: TreeEntry): Promise<boolean> {
  const file = join(directory, path);
  try {
    const stats = await lstat(file);
    // A submodule's files are not in the tree, so only one that is not checked out is safe.
    if (mode === '160000') return stats.isDirectory() && (await readdir(file)).length === 0;
    if (mode === '120000') {
      return stats.isSymbolicLink() && blobSha(await readlink(file, 'buffer')) === sha;
    }
    return stats.isFile() && blobSha(await readFile(file)) === sha;
  } catch {
    return false;
  }
}

const short = (sha: string) => sha.slice(0, 7);

/** How many differing files a message names. */
const NAMED = 5;

/** Why the checkout is not the reviewed config, or undefined when it is. */
async function findProblem(
  directory: string,
  head: Head | undefined,
  client: GitHubClient,
  metaRepo: string,
): Promise<string | undefined> {
  if (!head) {
    return (
      'Cannot read HEAD here, so mishka.yml cannot be compared with the default branch of ' +
      `${metaRepo}: run this from a git checkout of it.`
    );
  }
  const branch = await getDefaultBranch(client, metaRepo);
  if (head.branch !== branch) {
    const where = head.branch ? `on branch ${head.branch}` : 'on a detached HEAD';
    return (
      `The meta repo checkout is ${where}, not on ${branch}, the default branch of ` +
      `${metaRepo}: commit and merge your change, then check out ${branch}.`
    );
  }
  const sha = await getBranchHead(client, { repo: metaRepo, branch });
  if (head.sha !== sha) {
    return (
      `${branch} is at ${short(head.sha)} here but at ${short(sha)} on GitHub: run "git pull" ` +
      'first, and merge any local commits through a pull request.'
    );
  }
  const tree = await listTree(client, { repo: metaRepo, sha });
  if (!tree) {
    return `GitHub cannot list every file of ${metaRepo}, so the checkout cannot be compared.`;
  }
  // An untracked or ignored `mishka.yml` would otherwise be in nothing that is compared.
  if (!tree.some(({ path, mode }) => path === 'mishka.yml' && mode.startsWith('100'))) {
    return `mishka.yml is not a file on ${branch} on GitHub: commit and merge it first.`;
  }
  const changed: string[] = [];
  // One at a time: opening every file at once can run out of file descriptors.
  for (const entry of tree) {
    if (!(await matches(directory, entry))) changed.push(entry.path);
  }
  if (changed.length === 0) return undefined;
  const more = changed.length > NAMED ? ` and ${changed.length - NAMED} more` : '';
  return (
    `The checkout differs from ${branch} on GitHub in ${changed.slice(0, NAMED).join(', ')}` +
    `${more}: commit and merge the change first.`
  );
}

/**
 * For a release command to call before it writes anything or runs a hook. Returns the client to
 * go on with.
 *
 * @throws UsageError when the checkout is not the meta repo's default branch as GitHub has it,
 * unless the options say to carry on.
 */
export async function requireReviewedConfig(
  context: CliContext,
  client: GitHubClient,
  metaRepo: string,
  { allowUnreviewedConfig = false, warnOnly = false }: ReviewedConfigOptions,
): Promise<GitHubClient> {
  const head = await readHead(context.cwd);
  const problem = await findProblem(context.cwd, head, client, metaRepo);
  if (!problem) return client;
  if (!warnOnly && !allowUnreviewedConfig) throw new UsageError(problem);
  context.output.fail(printableLine(`Warning: Unreviewed config. ${problem}`));
  if (warnOnly) return client;
  const at = head?.sha ?? 'an unknown commit';
  return { ...client, commentNote: `Ran with unreviewed config at ${at}.` };
}
