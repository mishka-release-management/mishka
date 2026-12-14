/** Merges `mishka.yml` with each repo's `.mishka.yml`. The central file wins. */
import { ConfigError, ConfigLoadError } from './errors.js';
import { parseCentralConfig, parseRepoConfig } from './parse.js';
import type { ConfigReader } from './readers/reader.js';
import type { CentralConfig, RepoConfig } from './schema/v1.js';

type CentralRepo = CentralConfig['repos'][number];
type Deploy = NonNullable<CentralRepo['deploy']>;

type Precheck = NonNullable<CentralConfig['prechecks']>[number];

export type ResolvedRepo = CentralRepo &
  Pick<RepoConfig, 'hooks'> & {
    /** The central prechecks that run for this repo, in `mishka.yml` order. */
    prechecks?: Precheck[];
  };

export type ResolvedConfig = Omit<CentralConfig, 'repos'> & { repos: ResolvedRepo[] };

/** A value in a repo file that is not used because the central file decides it. */
export interface ConfigWarning {
  /** The repo's name in `mishka.yml`. Absent for a warning about `mishka.yml` itself. */
  repo?: string;
  /** The key the warning is about, such as `deploy.workflow`. */
  key: string;
  /** The file that holds the ignored value, or lacks the missing one. */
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

/** Merges two `deploy` blocks leaf by leaf, and names the leaves where `own` loses. */
function mergeDeploy(central: Deploy, own: Deploy): { deploy: Deploy; overridden: string[] } {
  const deploy: Deploy = { workflow: central.workflow };
  if (central.inputs || own.inputs) deploy.inputs = { ...own.inputs, ...central.inputs };

  const overridden = Object.entries(own.inputs ?? {})
    .filter(([name, value]) => deploy.inputs?.[name] !== value)
    .map(([name]) => `deploy.inputs.${name}`);
  if (own.workflow !== central.workflow) overridden.unshift('deploy.workflow');
  return { deploy, overridden };
}

/**
 * The central prechecks for one repo: those whose `repos` names it, plus those it opted in to.
 * The command always comes from `mishka.yml`; the repo file gives IDs only.
 *
 * @throws ConfigError when the repo file names an ID that `mishka.yml` does not define.
 */
function resolvePrechecks(
  central: CentralConfig,
  repo: string,
  own: RepoConfig | undefined,
  file: string,
): Precheck[] {
  const defined = central.prechecks ?? [];
  const opted = new Set(own?.prechecks);
  const unknown = [...opted].filter((id) => !defined.some((precheck) => precheck.id === id));
  if (unknown.length > 0) {
    throw new ConfigError(
      file,
      unknown.map((id) => ({
        path: 'prechecks',
        message: `Repo "${repo}" lists precheck "${id}", which mishka.yml does not define`,
      })),
    );
  }
  return defined.filter(({ id, repos }) => opted.has(id) || repos?.includes(repo));
}

/**
 * Precedence, key by key. A key that both files can set must be handled here.
 * `hooks`: only the repo file has it.
 * `prechecks`: see `resolvePrechecks`.
 * `deploy`: leaf by leaf. The central file wins where both set a leaf.
 */
function mergeRepo(central: CentralRepo, own: RepoConfig, file: string): MergedRepo {
  const repo: ResolvedRepo = { ...central };
  if (own.hooks) repo.hooks = own.hooks;

  let overridden: string[] = [];
  if (central.deploy && own.deploy) {
    ({ deploy: repo.deploy, overridden } = mergeDeploy(central.deploy, own.deploy));
  } else if (own.deploy) {
    repo.deploy = own.deploy;
  }

  const warnings = overridden.map((key) => ({
    repo: central.name,
    key,
    file,
    message: `"${key}" for repo "${central.name}" in ${file} is ignored: the central file's value wins`,
  }));
  return { repo, warnings };
}

/** What `mishka.yml` alone gives cause to warn about. */
export function centralWarnings(central: CentralConfig, file: string): ConfigWarning[] {
  if (central.release.owners?.length) return [];
  const message = `"release.owners" is not set in ${file}: only the Mishka bot's events will be trusted`;
  return [{ key: 'release.owners', file, message }];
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
        const parsed = own ? parseRepoConfig(own.text, own.file) : undefined;
        const file = own?.file ?? source.file;
        const merged =
          parsed === undefined
            ? { repo: { ...entry }, warnings: [] }
            : mergeRepo(entry, parsed, file);
        const prechecks = resolvePrechecks(central, entry.name, parsed, file);
        if (prechecks.length > 0) merged.repo.prechecks = prechecks;
        return merged;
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
    warnings: [
      ...centralWarnings(central, source.file),
      ...merged.flatMap(({ warnings }) => warnings),
    ],
  };
}
