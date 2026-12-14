/** Finds every config, repo and branch problem in one run, without writing anything. */
import type { GitHubClient } from '../github/client.js';
import { GitHubApiError } from '../github/errors.js';
import { ConfigError, ConfigLoadError } from './errors.js';
import { centralWarnings, loadConfig, type ConfigWarning } from './loader.js';
import { parseCentralConfig } from './parse.js';
import { createGitHubConfigReader } from './readers/github.js';
import type { ConfigReader } from './readers/reader.js';
import type { CentralConfig } from './schema/v1.js';

type Repo = CentralConfig['repos'][number];

export interface RepoValidation {
  /** The repo's name in `mishka.yml`. */
  repo: string;
  ok: boolean;
  problems: string[];
}

export interface ValidationResult {
  /** True when there is no problem of any kind. Warnings do not count. */
  ok: boolean;
  warnings: ConfigWarning[];
  /** One per repo in `mishka.yml`, in its order. Empty when that file cannot be used. */
  results: RepoValidation[];
  /** Problems that belong to no repo in particular. */
  configErrors: ConfigError[];
}

interface Checked {
  entry: Repo;
  problems: string[];
  /** Whether the source branch is there to read `.mishka.yml` from. */
  readable: boolean;
}

const sourceKey = (repo: string, ref: string) => `${repo}@${ref}`;

const invalid = (errors: ConfigError[]): ValidationResult => ({
  ok: false,
  warnings: [],
  results: [],
  configErrors: errors,
});

/** False when GitHub answers 404. Any other failure says nothing about the config. */
async function found(request: Promise<unknown>): Promise<boolean> {
  try {
    await request;
    return true;
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return false;
    throw error;
  }
}

async function checkRepo(client: GitHubClient, entry: Repo): Promise<Checked> {
  const [owner = '', repo = ''] = entry.repo.split('/');
  // GitHub answers 404 for a missing repo and for one the token cannot see.
  if (!(await found(client.rest.repos.get({ owner, repo })))) {
    const problem = `repository ${entry.repo} not found or not accessible`;
    return { entry, problems: [problem], readable: false };
  }

  const has = (branch: string) => found(client.rest.repos.getBranch({ owner, repo, branch }));
  const [source, target] = await Promise.all([has(entry.source), has(entry.target)]);
  const missing = (role: string, branch: string) =>
    `${role} branch "${branch}" not found in ${entry.repo}`;

  const problems: string[] = [];
  if (!source) problems.push(missing('source', entry.source));
  if (!target) problems.push(missing('target', entry.target));
  return { entry, problems, readable: source };
}

/**
 * Loads the repo files with the config loader and adds what it rejects to the repo it belongs
 * to. A repo whose source branch cannot be read is left out: that is already reported.
 */
async function checkRepoFiles(
  client: GitHubClient,
  central: ReturnType<ConfigReader['readCentral']>,
  checked: Checked[],
): Promise<{ warnings: ConfigWarning[]; configErrors: ConfigError[] }> {
  // Only `readRepoFile` is used, so there is no meta repo to name.
  const github = createGitHubConfigReader(client, { repo: '' });
  const unreadable = new Set(
    checked
      .filter(({ readable }) => !readable)
      .map(({ entry }) => sourceKey(entry.repo, entry.source)),
  );
  /** Which repo and ref each file came from, to find the owner of an error. */
  const files = new Map<string, string>();

  const reader: ConfigReader = {
    readCentral: () => central,
    async readRepoFile(repo, ref) {
      const key = sourceKey(repo, ref);
      if (unreadable.has(key)) return null;
      try {
        const source = await github.readRepoFile(repo, ref);
        if (source) files.set(source.file, key);
        return source;
      } catch (error) {
        if (error instanceof ConfigError) files.set(error.file, key);
        throw error;
      }
    },
  };

  try {
    const { warnings } = await loadConfig(reader);
    return { warnings, configErrors: [] };
  } catch (error) {
    if (!(error instanceof ConfigLoadError)) throw error;
    const configErrors: ConfigError[] = [];
    for (const failure of error.errors) {
      const key = files.get(failure.file);
      const owners = checked.filter(({ entry }) => sourceKey(entry.repo, entry.source) === key);
      if (owners.length === 0) configErrors.push(failure);
      // One problem per issue. Entries that share a file share its problems.
      const messages = failure.issues.map(
        (issue) => new ConfigError(failure.file, [issue]).message,
      );
      for (const { problems } of owners) {
        problems.push(...messages.filter((message) => !problems.includes(message)));
      }
    }
    // The loader gives no warnings when it fails, and this one needs no repo file.
    const { text, file } = await central;
    return { warnings: centralWarnings(parseCentralConfig(text, file), file), configErrors };
  }
}

/**
 * Checks `mishka.yml`, each repo's `.mishka.yml`, that every repo can be reached and that its
 * source and target branches exist. Only `mishka.yml` is read from `reader`; the rest comes
 * from GitHub. `connect` is not called when `mishka.yml` is unusable, so those problems are
 * reported without a token. GitHub errors other than 404 are thrown.
 */
export async function validateSetup(
  connect: () => Promise<GitHubClient>,
  reader: Pick<ConfigReader, 'readCentral'>,
): Promise<ValidationResult> {
  const central = reader.readCentral();
  let config: CentralConfig;
  try {
    const { text, file } = await central;
    config = parseCentralConfig(text, file);
  } catch (error) {
    // Without a valid central file there is no trustworthy list of repos to check.
    if (error instanceof ConfigError) return invalid([error]);
    throw error;
  }

  const client = await connect();
  const checked = await Promise.all(config.repos.map((entry) => checkRepo(client, entry)));
  const { warnings, configErrors } = await checkRepoFiles(client, central, checked);
  const results = checked.map(({ entry, problems }) => ({
    repo: entry.name,
    ok: problems.length === 0,
    problems,
  }));

  return {
    ok: configErrors.length === 0 && results.every(({ ok }) => ok),
    warnings,
    results,
    configErrors,
  };
}
