/**
 * A push to a source branch revises the releases that list the repo (#56), as `mishka refresh`
 * would, by the bot. A push that changes a `mishka.yml` drops the meta repo index. The payload
 * only says which releases to look at: everything that is run or written is read from GitHub.
 */
import { refreshRelease, type ListedRelease, type RefreshedRelease } from '@mishka-release/core';
import { installationOf, type Handler, type WebhookPayload } from '../registry.js';
import { parseKey, type ReleaseTask, type Runtime } from '../runtime.js';

const BRANCH = 'refs/heads/';
/** GitHub lists no more commits than this in one push. */
const MAX_LISTED_COMMITS = 2048;

/** The repo and branch a push moved. Undefined for a tag, or a deleted branch. */
function pushed(payload: WebhookPayload) {
  const { ref, deleted, forced, commits, repository } = payload;
  const { full_name: repo, default_branch: defaultBranch } = (repository ?? {}) as {
    full_name?: unknown;
    default_branch?: unknown;
  };
  if (typeof ref !== 'string' || !ref.startsWith(BRANCH) || deleted === true) return undefined;
  if (typeof repo !== 'string') return undefined;
  const branch = ref.slice(BRANCH.length);
  return { repo, branch, isDefault: branch === defaultBranch, forced, commits };
}

/**
 * Whether the push may have changed the root `mishka.yml`. A force push, and one with more
 * commits than are listed, can change it without saying so.
 */
function touchesConfig({ forced, commits }: { forced: unknown; commits: unknown }): boolean {
  if (forced === true) return true;
  if (!Array.isArray(commits)) return false;
  if (commits.length >= MAX_LISTED_COMMITS) return true;
  return (commits as Record<string, unknown>[]).some((commit) =>
    ['added', 'modified', 'removed'].some((change) => {
      const files = commit?.[change];
      return Array.isArray(files) && files.includes('mishka.yml');
    }),
  );
}

/** Whether the release takes `repo` from `branch`. */
function releasesFrom({ config }: ListedRelease, repo: string, branch: string): boolean {
  const wanted = repo.toLowerCase();
  return config.repos.some(
    (entry) => entry.repo.toLowerCase() === wanted && entry.source === branch,
  );
}

/** Refreshes a loaded release as the bot, with its hooks run as the App runs them. */
export async function refreshAsBot(
  runtime: Runtime,
  { client, key, loaded, signal }: ReleaseTask,
): Promise<RefreshedRelease> {
  const { logger } = runtime;
  const bot = await runtime.botLogin();
  signal.throwIfAborted();
  const workspace = runtime.hooks.open(client, parseKey(key).metaRepo, loaded.sha);
  try {
    // No actor: nobody asked for this.
    const refreshed = await refreshRelease(client, loaded.config, loaded.release, {
      at: new Date(runtime.now()).toISOString(),
      bot,
      signal,
      runHook: workspace.runHook,
    });
    const { rev, moved, superseded, ignored } = refreshed;
    for (const { url, reason } of ignored) {
      logger.warn(
        `${key}: ignored an event comment ${reason === 'edited' ? 'that was edited' : 'by an untrusted author'}: ${url}`,
      );
    }
    for (const repo of superseded) logger.info(`${key}: ${repo} moved again meanwhile`);
    logger.info(`${key}: refreshed; manifest rev ${rev}, ${moved.length} repo(s) moved`);
    return refreshed;
  } finally {
    await workspace.close();
  }
}

export function pushHandler(runtime: Runtime): Handler {
  const { logger } = runtime;
  return {
    async keyOf(_eventName, payload) {
      const push = pushed(payload);
      const installation = installationOf(payload);
      if (!push || installation === undefined) return [];
      if (push.isDefault && touchesConfig(push)) runtime.invalidate(installation);
      // Asked even then: a meta repo can be a release's service repo too.
      const releases = await runtime.releasesFor(installation, push.repo);
      return releases
        .filter((listed) => releasesFrom(listed, push.repo, push.branch))
        .map(({ key }) => key);
    },

    async handle({ key, client, signal }) {
      const loaded = await runtime.load(client, key);
      if (!loaded) {
        logger.info(`${key}: the release is no longer open; nothing was refreshed`);
        return;
      }
      await refreshAsBot(runtime, { client, key, loaded, signal });
    },
  };
}
