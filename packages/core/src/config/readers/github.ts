import type { GitHubClient } from '../../github/client.js';
import { GitHubApiError } from '../../github/errors.js';
import { ConfigError, ConfigNotFoundError } from '../errors.js';
import type { ConfigReader, ConfigSource } from './reader.js';

/** The repo that holds `mishka.yml`. */
export interface MetaRepo {
  /** `owner/name`. */
  repo: string;
  /** Defaults to the repo's default branch. */
  ref?: string;
}

export function createGitHubConfigReader(
  client: Pick<GitHubClient, 'rest'>,
  meta: MetaRepo,
): ConfigReader {
  const label = (repo: string, path: string, ref?: string) =>
    `${repo}${ref ? `@${ref}` : ''}:${path}`;

  /** `null` when GitHub answers 404. */
  async function read(repo: string, path: string, ref?: string): Promise<ConfigSource | null> {
    const [owner = '', name = ''] = repo.split('/');
    const file = label(repo, path, ref);
    let data;
    try {
      ({ data } = await client.rest.repos.getContent({
        owner,
        repo: name,
        path,
        ...(ref ? { ref } : {}),
      }));
    } catch (error) {
      if (error instanceof GitHubApiError && error.status === 404) return null;
      throw error;
    }
    // A directory is a list, and a file over 1 MB comes back without its content.
    if (Array.isArray(data) || data.type !== 'file' || data.encoding !== 'base64') {
      throw new ConfigError(file, [{ path: '', message: 'Expected a file under 1 MB' }]);
    }
    return { text: Buffer.from(data.content, 'base64').toString('utf8'), file };
  }

  /** A 404 on a file also covers a missing branch or repo, which must not pass as "no file". */
  async function requireBranch(repo: string, ref: string, file: string): Promise<void> {
    const [owner = '', name = ''] = repo.split('/');
    try {
      await client.rest.repos.getBranch({ owner, repo: name, branch: ref });
    } catch (error) {
      if (!(error instanceof GitHubApiError && error.status === 404)) throw error;
      const message = `branch "${ref}" not found in ${repo}, or the repository is not accessible`;
      throw new ConfigError(file, [{ path: '', message }]);
    }
  }

  return {
    async readCentral() {
      const source = await read(meta.repo, 'mishka.yml', meta.ref);
      if (!source) {
        const file = label(meta.repo, 'mishka.yml', meta.ref);
        throw new ConfigNotFoundError(file, [{ path: '', message: 'File not found' }]);
      }
      return source;
    },
    async readRepoFile(repo, ref) {
      const source = await read(repo, '.mishka.yml', ref);
      if (!source) await requireBranch(repo, ref, label(repo, '.mishka.yml', ref));
      return source;
    },
  };
}
