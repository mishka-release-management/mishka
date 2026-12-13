import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigError } from '../errors.js';
import type { ConfigReader, ConfigSource } from './reader.js';

export interface LocalReaderOptions {
  /** The directory that holds `mishka.yml`. */
  dir: string;
  /** Where each repo's files are, by `owner/name`. A repo left out has no `.mishka.yml`. */
  repoDirs?: Record<string, string>;
}

async function readIfPresent(file: string): Promise<ConfigSource | null> {
  try {
    return { text: await readFile(file, 'utf8'), file };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Reads the files as they are on disk, so the source ref does not apply. */
export function createLocalConfigReader({ dir, repoDirs = {} }: LocalReaderOptions): ConfigReader {
  return {
    async readCentral() {
      const file = join(dir, 'mishka.yml');
      const source = await readIfPresent(file);
      if (!source) throw new ConfigError(file, [{ path: '', message: 'File not found' }]);
      return source;
    },
    async readRepoFile(repo) {
      const repoDir = repoDirs[repo];
      return repoDir === undefined ? null : readIfPresent(join(repoDir, '.mishka.yml'));
    },
  };
}
