import { execFile } from 'node:child_process';

/** Resolves with the standard output of `git <args>` run in `cwd`. */
export type GitRunner = (args: string[], cwd: string) => Promise<string>;

export const runGit: GitRunner = (args, cwd) =>
  new Promise((resolve, reject) => {
    execFile('git', args, { cwd }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

const GITHUB_REMOTE =
  /^(?:(?:https?|ssh|git):\/\/(?:[^/@]+@)?(?:ssh\.)?github\.com(?::\d+)?\/|(?:[^/@]+@)?github\.com:)([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/i;

/** The `owner/name` of a github.com remote URL, or undefined for any other URL. */
export function parseGitHubRemote(url: string): string | undefined {
  const match = GITHUB_REMOTE.exec(url.trim());
  return match ? `${match[1]}/${match[2]}` : undefined;
}

/**
 * The GitHub repository whose working tree has `directory` as its root, from the `origin`
 * remote. Undefined in a subdirectory: the repository around it is not the meta repo.
 */
export async function originRepo(
  directory: string,
  run: GitRunner = runGit,
): Promise<string | undefined> {
  try {
    if ((await run(['rev-parse', '--show-prefix'], directory)).trim()) return undefined;
    return parseGitHubRemote(await run(['remote', 'get-url', 'origin'], directory));
  } catch {
    // Not a git repository, no origin, or no git at all.
    return undefined;
  }
}
