/**
 * Which of an installation's repos are meta repos, found by their files alone: a root
 * `mishka.yml` on the default branch, whatever the repo is called (#73).
 */
import { ConfigError, ConfigLoadError, ConfigNotFoundError } from '../config/errors.js';
import { loadConfig, type ResolvedConfig } from '../config/loader.js';
import { parseCentralConfig } from '../config/parse.js';
import { createGitHubConfigReader } from '../config/readers/github.js';
import type { CentralConfig } from '../config/schema/v1.js';
import type { GitHubClient } from '../github/client.js';
import { GitHubApiError } from '../github/errors.js';
import { noopLogger, type Logger } from '../logger.js';
import { AmbiguousReleaseError, findOpenRelease, NoOpenReleaseError } from '../release/find.js';
import type { OpenRelease } from '../release/find.js';
import { ManifestCorruptError } from '../state/manifest.js';

const TTL_MS = 10 * 60 * 1000;
const PAGE_SIZE = 100;
/** Repos read at a time, so that a failed rebuild does not go on to ask for all the rest. */
const BATCH_SIZE = 10;

export interface MetaRepoEntry {
  /** `owner/name`, as GitHub spells it. */
  repo: string;
  /** `mishka.yml` alone: the service repos' own files are not read to find meta repos. */
  config: CentralConfig;
}

export interface MetaRepoIndex {
  metaRepos(): Promise<readonly MetaRepoEntry[]>;
  /** The meta repos whose config lists `serviceRepo`, which is `owner/name` in any case. */
  metaReposListing(serviceRepo: string): Promise<readonly MetaRepoEntry[]>;
  /** Makes the next call read GitHub again. */
  invalidate(): void;
}

export interface MetaRepoIndexOptions {
  ttlMs?: number;
  /** Milliseconds since the epoch; replaces `Date.now`, for tests. */
  now?: () => number;
  logger?: Logger;
}

export interface ListedRelease {
  metaRepo: string;
  /** The full config, read now, with each service repo's `.mishka.yml` merged in. */
  config: ResolvedConfig;
  release: OpenRelease;
}

/**
 * A failure that says nothing about other repos: a config or release that is wrong, or GitHub
 * refusing this one repo. A rate limit also arrives as 403, so one GitHub marked as such is not
 * a refusal; nor are 429, 5xx and network errors.
 */
function skipsOnlyThisRepo(error: unknown): error is Error {
  if (error instanceof ConfigError || error instanceof ConfigLoadError) return true;
  if (error instanceof AmbiguousReleaseError || error instanceof ManifestCorruptError) return true;
  if (!(error instanceof GitHubApiError) || error.rateLimit || error.network) return false;
  // Forbidden, missing, issues turned off, or blocked for legal reasons.
  return [403, 404, 410, 451].includes(error.status ?? 0);
}

/**
 * The meta repos of one installation, cached in memory. `client` must act as that installation.
 * A repo whose `mishka.yml` is wrong, or that GitHub refuses to show, is logged and left out.
 * Any other failure fails the whole call and nothing is cached, so that a rate limit or an
 * outage is never remembered as "no meta repos".
 */
export function createMetaRepoIndex(
  client: GitHubClient,
  { ttlMs = TTL_MS, now = Date.now, logger = noopLogger }: MetaRepoIndexOptions = {},
): MetaRepoIndex {
  let cached: { entries: readonly MetaRepoEntry[]; builtAt: number } | undefined;
  let pending: Promise<readonly MetaRepoEntry[]> | undefined;

  async function load(repo: string): Promise<MetaRepoEntry | undefined> {
    try {
      const { text, file } = await createGitHubConfigReader(client, { repo }).readCentral();
      return { repo, config: parseCentralConfig(text, file) };
    } catch (error) {
      if (error instanceof ConfigNotFoundError) return undefined;
      if (!skipsOnlyThisRepo(error)) throw error;
      logger.error(`Left ${repo} out of the meta repos: ${error.message}`);
      return undefined;
    }
  }

  async function build(): Promise<readonly MetaRepoEntry[]> {
    const installed = await client.paginate(client.rest.apps.listReposAccessibleToInstallation, {
      per_page: PAGE_SIZE,
    });
    // GitHub refuses to read a disabled repo, which would fail every rebuild.
    const names = installed
      .filter((repo) => !repo.archived && !repo.disabled)
      .map((repo) => repo.full_name);

    const entries: MetaRepoEntry[] = [];
    for (let start = 0; start < names.length; start += BATCH_SIZE) {
      const batch = await Promise.all(names.slice(start, start + BATCH_SIZE).map(load));
      entries.push(...batch.filter((entry) => entry !== undefined));
    }
    return entries;
  }

  /** Callers share one rebuild. One that `invalidate` overtook is not kept. */
  function rebuild(): Promise<readonly MetaRepoEntry[]> {
    const builtAt = now();
    const running: Promise<readonly MetaRepoEntry[]> = build().then(
      (entries) => {
        if (pending === running) {
          cached = { entries, builtAt };
          pending = undefined;
        }
        return entries;
      },
      (error: unknown) => {
        if (pending === running) pending = undefined;
        throw error;
      },
    );
    return running;
  }

  async function metaRepos(): Promise<readonly MetaRepoEntry[]> {
    if (cached && now() - cached.builtAt < ttlMs) return cached.entries;
    return (pending ??= rebuild());
  }

  return {
    metaRepos,
    async metaReposListing(serviceRepo) {
      const wanted = serviceRepo.toLowerCase();
      const entries = await metaRepos();
      return entries.filter(({ config }) =>
        config.repos.some(({ repo }) => repo.toLowerCase() === wanted),
      );
    },
    invalidate() {
      cached = undefined;
      pending = undefined;
    },
  };
}

/**
 * The open release of each meta repo that lists `serviceRepo`, with that meta repo's full
 * config. A meta repo with none open is skipped. One whose release or config cannot be read is
 * logged and skipped, and named to `onSkip`, for a caller that must not miss one.
 */
export async function releasesForRepo(
  client: GitHubClient,
  index: MetaRepoIndex,
  serviceRepo: string,
  { logger = noopLogger, onSkip }: { logger?: Logger; onSkip?: (metaRepo: string) => void } = {},
): Promise<ListedRelease[]> {
  const listing = await index.metaReposListing(serviceRepo);
  const found = await Promise.all(
    listing.map(async ({ repo }): Promise<ListedRelease | undefined> => {
      try {
        const release = await findOpenRelease(client, repo);
        const { config } = await loadConfig(createGitHubConfigReader(client, { repo }));
        return { metaRepo: repo, config, release };
      } catch (error) {
        if (error instanceof NoOpenReleaseError) return undefined;
        if (!skipsOnlyThisRepo(error)) throw error;
        logger.error(`Skipped the release of ${repo}: ${error.message}`);
        onSkip?.(repo);
        return undefined;
      }
    }),
  );
  return found.filter((release) => release !== undefined);
}
