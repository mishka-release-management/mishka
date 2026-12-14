/**
 * Compare two refs of one repository: what `head` has that `base` does not, measured from where
 * they diverged. This adapter only reports facts; prechecks decide what they mean.
 */
import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';

export interface ComparedCommit {
  sha: string;
  /** The whole message, not only its first line. */
  message: string;
  /** Login of the author, or null when the commit is not linked to a GitHub account. */
  author: string | null;
}

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'removed' | 'renamed';
  /** Set on renamed files. */
  previousPath?: string;
}

export interface Comparison {
  aheadBy: number;
  behindBy: number;
  /** SHA of the commit the two refs diverged at. */
  mergeBase: string;
  /** The commits ahead, oldest first. */
  commits: ComparedCommit[];
  files: ChangedFile[];
}

const PAGE_SIZE = 100;
/** The most files GitHub's compare lists. Nothing in the response says the list was cut short. */
const COMPARE_FILE_LIMIT = 300;

interface Repo {
  owner: string;
  repo: string;
}

function toStatus(status: string): ChangedFile['status'] {
  if (status === 'added' || status === 'removed' || status === 'renamed') return status;
  // A copy is a new path. The rest ("changed" is a change of file type) are edits of one.
  return status === 'copied' ? 'added' : 'modified';
}

function toFile(data: {
  filename: string;
  status: string;
  previous_filename?: string;
}): ChangedFile {
  const status = toStatus(data.status);
  return {
    path: data.filename,
    status,
    ...(status === 'renamed' && data.previous_filename
      ? { previousPath: data.previous_filename }
      : {}),
  };
}

/** Every file and submodule in a tree, by path, with what would make it differ. */
async function readTree(
  client: GitHubClient,
  repo: Repo,
  sha: string,
): Promise<Map<string, string>> {
  const { data } = await client.rest.git.getTree({ ...repo, tree_sha: sha, recursive: '1' });
  if (data.truncated) {
    throw new GitHubApiError(
      `Cannot list the changed files of ${repo.owner}/${repo.repo}: GitHub truncated the ` +
        `recursive tree ${sha}, so the list would be incomplete`,
    );
  }
  return new Map(
    data.tree
      .filter((entry) => entry.type !== 'tree')
      .map((entry) => [String(entry.path), `${entry.mode} ${entry.sha}`]),
  );
}

/** The files that differ between two trees. A rename shows as one removal and one addition. */
async function diffTrees(
  client: GitHubClient,
  repo: Repo,
  { from, to }: { from: string; to: string },
): Promise<ChangedFile[]> {
  const before = await readTree(client, repo, from);
  const after = await readTree(client, repo, to);
  const files: ChangedFile[] = [];
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (!before.has(path)) files.push({ path, status: 'added' });
    else if (!after.has(path)) files.push({ path, status: 'removed' });
    else if (before.get(path) !== after.get(path)) files.push({ path, status: 'modified' });
  }
  return files;
}

/**
 * Reports the commits `head` is ahead of and behind `base`, and every file changed on `head` since
 * it diverged from `base`. `repo` is written `owner/name`; the refs are branches, tags or SHAs.
 *
 * GitHub lists at most 300 changed files. When it lists that many, the files come from comparing
 * the merge base's tree with the head's instead, which cannot tell a rename from a removal and an
 * addition.
 *
 * With `files: false` the file list is not built: `files` is empty, and no tree is read.
 *
 * @throws GitHubApiError when a ref is not found, or the whole answer cannot be read.
 */
export async function compareRefs(
  client: GitHubClient,
  { repo, base, head }: { repo: string; base: string; head: string },
  { files: withFiles = true }: { files?: boolean } = {},
): Promise<Comparison> {
  const [owner = '', name = ''] = repo.split('/');
  const params: Repo = { owner, repo: name };
  const readPage = async (page: number) => {
    const { data } = await client.rest.repos.compareCommitsWithBasehead({
      ...params,
      basehead: `${base}...${head}`,
      per_page: PAGE_SIZE,
      page,
    });
    return data;
  };

  let first;
  try {
    first = await readPage(1);
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 404) throw error;
    throw new GitHubApiError(
      `Cannot compare "${base}" with "${head}" in ${repo}: the repository or one of the refs ` +
        `was not found. ${error.message}`,
      { status: 404 },
    );
  }

  const commits = [...first.commits];
  for (let page = 2; commits.length < first.ahead_by; page += 1) {
    const { commits: more } = await readPage(page);
    if (more.length === 0) {
      throw new GitHubApiError(
        `GitHub listed only ${commits.length} of the ${first.ahead_by} commits that "${head}" ` +
          `is ahead of "${base}" in ${repo}`,
      );
    }
    commits.push(...more);
  }
  // A push between pages adds commits at the end; keep to the ones the first page counted.
  commits.splice(first.ahead_by);

  let files = withFiles ? (first.files ?? []).map(toFile) : [];
  if (files.length >= COMPARE_FILE_LIMIT) {
    // The head is the one commit ahead that no other commit ahead builds on. Taking it from this
    // answer, not by looking `head` up again, keeps a later push out of the result.
    const parents = new Set(commits.flatMap((commit) => commit.parents.map(({ sha }) => sha)));
    const tip = commits.find((commit) => !parents.has(commit.sha));
    if (!tip) {
      throw new GitHubApiError(`Cannot tell which commit "${head}" points at in ${repo}`);
    }
    files = await diffTrees(client, params, {
      from: first.merge_base_commit.commit.tree.sha,
      to: tip.commit.tree.sha,
    });
  }

  return {
    aheadBy: first.ahead_by,
    behindBy: first.behind_by,
    mergeBase: first.merge_base_commit.sha,
    commits: commits.map(({ sha, commit, author }) => ({
      sha,
      message: commit.message,
      author: author && 'login' in author ? author.login : null,
    })),
    files,
  };
}
