/**
 * A completed deploy workflow run is recorded at once (#57), by syncing every release it may
 * belong to. The payload only says which releases to look at: what ran is read from GitHub.
 */
import { syncDeploys, type ListedRelease } from '@mishka-release/core';
import { installationOf, type Handler, type WebhookPayload } from '../registry.js';
import type { ReleaseTask, Runtime } from '../runtime.js';

/** The repo and workflow file a completed run is of. */
function completedRun(payload: WebhookPayload) {
  if (payload['action'] !== 'completed') return undefined;
  const repo = (payload['repository'] as { full_name?: unknown } | null | undefined)?.full_name;
  const path = (payload['workflow_run'] as { path?: unknown } | null | undefined)?.path;
  if (typeof repo !== 'string' || typeof path !== 'string') return undefined;
  // GitHub can write the ref after the path, as `…/deploy.yml@main`.
  return { repo, path: path.split('@', 1)[0]! };
}

/** Whether the release has `repo` and deploys it with the workflow at `path`. */
function deploys({ config, release }: ListedRelease, repo: string, path: string): boolean {
  const wanted = repo.toLowerCase();
  return config.repos.some(
    ({ name, repo, deploy }) =>
      repo.toLowerCase() === wanted &&
      deploy !== undefined &&
      path === `.github/workflows/${deploy.workflow}` &&
      // Sync records nothing for a repo the config gained after the release opened.
      Object.hasOwn(release.manifest.repos, name),
  );
}

/** Records a loaded release's completed deploy runs as the bot. */
export async function syncAsBot(
  runtime: Runtime,
  { client, key, loaded, signal }: ReleaseTask,
): Promise<void> {
  const { logger } = runtime;
  const bot = await runtime.botLogin();
  signal.throwIfAborted();
  // The whole release, not only one repo: a sync is idempotent. It reads the config but runs
  // none of its hooks or commands.
  const { runs, warnings, ignored } = await syncDeploys(client, loaded.config, loaded.release, {
    at: new Date(runtime.now()).toISOString(),
    bot,
    signal,
  });
  for (const warning of warnings) logger.warn(`${key}: ${warning}`);
  for (const { url, reason } of ignored) {
    logger.warn(
      `${key}: ignored an event comment ${reason === 'edited' ? 'that was edited' : 'by an untrusted author'}: ${url}`,
    );
  }
  logger.info(`${key}: recorded ${runs.length} deploy run(s)`);
}

export function workflowRunHandler(runtime: Runtime): Handler {
  const { logger } = runtime;
  return {
    async keyOf(_eventName, payload) {
      const run = completedRun(payload);
      const installation = installationOf(payload);
      if (!run || installation === undefined) return [];
      const releases = await runtime.releasesFor(installation, run.repo);
      return releases.filter((listed) => deploys(listed, run.repo, run.path)).map(({ key }) => key);
    },

    async handle({ key, client, signal }) {
      const loaded = await runtime.load(client, key);
      if (!loaded) {
        logger.info(`${key}: the release is no longer open; nothing was synced`);
        return;
      }
      await syncAsBot(runtime, { client, key, loaded, signal });
    },
  };
}
