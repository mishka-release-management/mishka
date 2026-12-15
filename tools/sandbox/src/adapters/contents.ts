import { GitHubApiError, type GitHubClient } from '../github.js';

/**
 * The text of a file at a ref, or null when there is no such file.
 *
 * @throws GitHubApiError when the path is not a file, or is over 1 MB, or cannot be read.
 */
export async function getFileText(
  client: GitHubClient,
  { repo, path, ref }: { repo: string; path: string; ref: string },
): Promise<string | null> {
  const [owner = '', name = ''] = repo.split('/');
  let data;
  try {
    ({ data } = await client.rest.repos.getContent({ owner, repo: name, path, ref }));
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return null;
    throw error;
  }
  // A directory is a list, and a file over 1 MB comes back without its content.
  if (Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64') {
    throw new GitHubApiError(`Cannot read ${path} in ${repo}: it is not a file of at most 1 MB`);
  }
  return Buffer.from(data.content, 'base64').toString('utf8');
}
