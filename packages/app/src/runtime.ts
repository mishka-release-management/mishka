/**
 * What every webhook handler shares: the installation's meta repos, the bot login, and a
 * release read fresh when its turn in the queue comes.
 *
 * It is memory only, and all that it keeps for an installation is kept under that installation's
 * ID, so that one installation never reads through another's client.
 */
import {
  createGitHubConfigReader,
  createMetaRepoIndex,
  findOpenRelease,
  getDefaultBranchHead,
  loadConfig,
  NoOpenReleaseError,
  releasesForRepo,
  appBotLogin,
  type GitHubClient,
  type ListedRelease,
  type Logger,
  type MetaRepoIndex,
  type OpenRelease,
  type ResolvedConfig,
} from '@mishka-release/core';
import { releaseKey } from './queue.js';
import type { ClientFor } from './registry.js';
import { createHookWorkspaces, type HookWorkspaces } from './workspace.js';

/** The queue key of one release, `<meta repo>#<release issue number>`. */
export const keyFor: (metaRepo: string, issueNumber: number) => string = releaseKey;

const KEY = /^([^/#\s]+\/[^/#\s]+)#([1-9]\d*)$/;

/** Reverses `keyFor`. The meta repo comes back in lower case, which GitHub accepts. */
export function parseKey(key: string): { metaRepo: string; issueNumber: number } {
  const [, metaRepo, number] = KEY.exec(key) ?? [];
  const issueNumber = Number(number);
  if (!metaRepo || !Number.isSafeInteger(issueNumber)) {
    throw new TypeError(`Not a release key: ${key}`);
  }
  return { metaRepo, issueNumber };
}

/** A release as it stands now. */
export interface LoadedRelease {
  config: ResolvedConfig;
  release: OpenRelease;
  /** The commit of the meta repo's default branch that `mishka.yml` was read from. */
  sha: string;
}

/** One release to work on, in its turn of the queue. */
export interface ReleaseTask {
  client: GitHubClient;
  key: string;
  loaded: LoadedRelease;
  /** Once aborted, nothing more may be written. */
  signal: AbortSignal;
}

export interface Runtime {
  /** Where the hooks of a release run. */
  hooks: HookWorkspaces;
  /** The installation's meta repo index, created on first use. */
  indexFor(installationId: number): Promise<MetaRepoIndex>;
  /** Forgets the installation's index, so that the next lookup reads GitHub again. */
  invalidate(installationId: number): void;
  /** The login the App writes as, `<slug>[bot]`. Asked for once. */
  botLogin(): Promise<string>;
  /**
   * The open release of each meta repo that lists `serviceRepo`, each with its queue key and
   * the meta repo's config as it is now. Which meta repos are asked comes from the index.
   * `onSkip` names each of them whose release could not be read, which is left out.
   */
  releasesFor(
    installationId: number,
    serviceRepo: string,
    onSkip?: (metaRepo: string) => void,
  ): Promise<(ListedRelease & { key: string })[]>;
  /**
   * The release a key names, with its config, both read now and never from the index. Call it in
   * `handle`, with the handler's client, so that a write follows what GitHub says when the
   * release's turn comes. Null when that release is no longer open.
   */
  load(client: GitHubClient, key: string): Promise<LoadedRelease | null>;
  /** Milliseconds since the epoch. */
  now(): number;
  logger: Logger;
}

export interface RuntimeOptions {
  /** The client of an installation: the server's, so that its installation token is shared. */
  clientFor: ClientFor;
  /** Acts as the App itself (`appJwtAuth`). Only the bot login is asked of it. */
  jwtClient: GitHubClient;
  logger: Logger;
  /** Replaces `Date.now`, for tests. */
  now?: () => number;
  /** Replaces `process.env`, which the hook settings are read from, for tests. */
  env?: NodeJS.ProcessEnv;
}

export function createRuntime({
  clientFor,
  jwtClient,
  logger,
  now = Date.now,
  env = process.env,
}: RuntimeOptions): Runtime {
  const hooks = createHookWorkspaces({ env, logger });
  const indexes = new Map<number, Promise<MetaRepoIndex>>();
  let bot: Promise<string> | undefined;

  function indexFor(installationId: number): Promise<MetaRepoIndex> {
    let index = indexes.get(installationId);
    if (!index) {
      index = clientFor(installationId).then((client) =>
        createMetaRepoIndex(client, { logger, now }),
      );
      indexes.set(installationId, index);
      // A failure is not kept: the next event tries again.
      const created = index;
      created.catch(() => {
        if (indexes.get(installationId) === created) indexes.delete(installationId);
      });
    }
    return index;
  }

  function botLogin(): Promise<string> {
    if (!bot) {
      bot = appBotLogin(jwtClient);
      bot.catch(() => (bot = undefined));
    }
    return bot;
  }

  return {
    hooks,
    indexFor,
    // Dropped rather than told to refresh: it may not have been created yet.
    invalidate: (installationId) => void indexes.delete(installationId),
    botLogin,
    async releasesFor(installationId, serviceRepo, onSkip) {
      const [client, index] = await Promise.all([
        clientFor(installationId),
        indexFor(installationId),
      ]);
      const releases = await releasesForRepo(client, index, serviceRepo, {
        logger,
        ...(onSkip && { onSkip }),
      });
      return releases.map((listed) => ({
        ...listed,
        key: keyFor(listed.metaRepo, listed.release.issue.number),
      }));
    },
    async load(client, key) {
      const { metaRepo, issueNumber } = parseKey(key);
      let release: OpenRelease;
      try {
        release = await findOpenRelease(client, metaRepo, { number: issueNumber });
      } catch (error) {
        if (error instanceof NoOpenReleaseError) return null;
        throw error;
      }
      // The commit first, so that the config and the hooks' files cannot differ.
      const sha = await getDefaultBranchHead(client, metaRepo);
      const reader = createGitHubConfigReader(client, { repo: metaRepo, ref: sha });
      const { config } = await loadConfig(reader);
      const configured = config.release.bot;
      if (configured !== undefined) {
        // Once per load: the CLI would trust a login this App never posts as.
        const own = await botLogin().catch(() => undefined);
        if (own !== undefined && own.toLowerCase() !== configured.toLowerCase()) {
          logger.warn(`${key}: release.bot is ${configured}, but this App posts as ${own}`);
        }
      }
      return { config, release, sha };
    },
    now,
    logger,
  };
}
