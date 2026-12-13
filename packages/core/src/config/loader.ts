/** Merges `mishka.yml` with each repo's `.mishka.yml`. The central file wins. */
import { ConfigError, ConfigLoadError } from './errors.js';
import { parseCentralConfig, parseRepoConfig } from './parse.js';
import type { ConfigReader } from './readers/reader.js';
import type { CentralConfig, RepoConfig } from './schema/v1.js';

type CentralRepo = CentralConfig['repos'][number];
type Deploy = NonNullable<CentralRepo['deploy']>;

export type ResolvedRepo = CentralRepo & Pick<RepoConfig, 'hooks' | 'prechecks'>;

export type ResolvedConfig = Omit<CentralConfig, 'repos'> & { repos: ResolvedRepo[] };

/** A value in a repo file that is not used because the central file decides it. */
export interface ConfigWarning {
  /** The repo's name in `mishka.yml`. */
  repo: string;
  /** The overridden key, such as `deploy.workflow`. */
  key: string;
  /** The repo file that holds the ignored value. */
  file: string;
  message: string;
}

export interface LoadedConfig {
  config: ResolvedConfig;
  warnings: ConfigWarning[];
}

interface MergedRepo {
  repo: ResolvedRepo;
  warnings: ConfigWarning[];
}

/**
 * The keys of a repo's `deploy` block that the central block overrides. The central block is
 * used whole, so an input that only the repo file sets is ignored too.
 */
function overriddenKeys(central: Deploy, own: Deploy): string[] {
  const inputs = Object.entries(own.inputs ?? {})
    .filter(([name, value]) => central.inputs?.[name] !== value)
    .map(([name]) => `deploy.inputs.${name}`);
  return own.workflow === central.workflow ? inputs : ['deploy.workflow', ...inputs];
}

/**
 * Precedence, key by key. A key that both files can set must be handled here.
 * `hooks`, `prechecks`: only the repo file has them.
 * `deploy`: the central file when it sets it, otherwise the repo file.
 */
function mergeRepo(central: CentralRepo, own: RepoConfig, file: string): MergedRepo {
  const repo: ResolvedRepo = { ...central };
  if (own.hooks) repo.hooks = own.hooks;
  if (own.prechecks) repo.prechecks = own.prechecks;

  const deploy = central.deploy ?? own.deploy;
  if (deploy) repo.deploy = deploy;

  const keys = central.deploy && own.deploy ? overriddenKeys(central.deploy, own.deploy) : [];
  const warnings = keys.map((key) => ({
    repo: central.name,
    key,
    file,
    message: `"${key}" for repo "${central.name}" in ${file} is ignored: the central file's "deploy" wins`,
  }));
  return { repo, warnings };
}

/**
 * Loads the config every command works from. An unreadable or invalid central file fails at
 * once; invalid repo files are collected into one `ConfigLoadError`.
 */
export async function loadConfig(reader: ConfigReader): Promise<LoadedConfig> {
  const source = await reader.readCentral();
  const central = parseCentralConfig(source.text, source.file);

  const results = await Promise.all(
    central.repos.map(async (entry): Promise<MergedRepo | ConfigError> => {
      try {
        const own = await reader.readRepoFile(entry.repo, entry.source);
        if (!own) return { repo: entry, warnings: [] };
        return mergeRepo(entry, parseRepoConfig(own.text, own.file), own.file);
      } catch (error) {
        if (error instanceof ConfigError) return error;
        throw error;
      }
    }),
  );

  const errors = results.filter((result) => result instanceof ConfigError);
  if (errors.length > 0) throw new ConfigLoadError(errors);
  const merged = results as MergedRepo[];

  return {
    config: { ...central, repos: merged.map(({ repo }) => repo) },
    warnings: merged.flatMap(({ warnings }) => warnings),
  };
}
