/**
 * The scheduled reconcile (#59): webhooks get missed, so while a release is open it is refreshed
 * and its deploy runs are synced at startup and then once every interval, as the bot. Both are
 * idempotent, so a current record gets no writes. It keeps no state: what is open is read from
 * GitHub each time.
 */
import { findOpenRelease, NoOpenReleaseError, type GitHubClient, type Logger } from '@mishka/core';
import { withDeadline } from './deadline.js';
import { describeError } from './describe.js';
import { refreshAsBot } from './handlers/push.js';
import { syncAsBot } from './handlers/workflow-run.js';
import type { ReleaseQueue } from './queue.js';
import type { ClientFor } from './registry.js';
import { keyFor, type Runtime } from './runtime.js';
import { HANDLER_TIMEOUT_MS } from './server.js';

const PAGE_SIZE = 100;

export interface ReconcileOptions {
  runtime: Runtime;
  /** Acts as the App itself (`appJwtAuth`): it lists the installations. */
  jwtClient: GitHubClient;
  clientFor: ClientFor;
  /** The server's queue, so that one release is never worked on twice at once. */
  queue: ReleaseQueue;
  /** From the end of one tick to the start of the next. */
  intervalMs: number;
  logger: Logger;
  /** How long one release, or one read while looking for them, may take; five minutes. */
  timeoutMs?: number;
}

/**
 * Brings one release up to date, as its webhooks would have. Run it in the release's turn of
 * the queue.
 */
export async function reconcileRelease(
  runtime: Runtime,
  client: GitHubClient,
  key: string,
  signal: AbortSignal,
): Promise<void> {
  const gone = () =>
    runtime.logger.info(`${key}: the release is no longer open; nothing was reconciled`);
  const loaded = await runtime.load(client, key);
  if (!loaded) return gone();
  signal.throwIfAborted();
  const { rev } = await refreshAsBot(runtime, { client, key, loaded, signal });
  // A sync refuses a release whose manifest the issue no longer holds.
  const current = rev === loaded.release.manifest.rev ? loaded : await runtime.load(client, key);
  if (!current) return gone();
  signal.throwIfAborted();
  await syncAsBot(runtime, { client, key, loaded: current, signal });
}

/**
 * Runs a tick now, and another `intervalMs` after each one has finished, so that ticks never
 * overlap. Returns `stop`, after which no tick starts and no further release is reconciled; one
 * that is being reconciled finishes.
 */
export function startReconcile({
  runtime,
  jwtClient,
  clientFor,
  queue,
  intervalMs,
  logger,
  timeoutMs = HANDLER_TIMEOUT_MS,
}: ReconcileOptions): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const failed = (what: string) => (error: unknown) =>
    logger.error(`Reconcile: ${what} failed: ${describeError(error)}`);
  /** So that a read that never answers cannot end the schedule. */
  const within = <T>(work: () => Promise<T>) => withDeadline(timeoutMs, work);

  const enqueue = (client: GitHubClient, key: string) =>
    queue
      .run(key, async () => {
        if (stopped) return;
        await withDeadline(timeoutMs, (signal) => reconcileRelease(runtime, client, key, signal));
      })
      .catch(failed(key));

  /** Queues every open release, and settles when all of them have been reconciled. */
  async function tick(): Promise<void> {
    const tasks: Promise<void>[] = [];
    const installations = await within(() =>
      jwtClient.paginate(jwtClient.rest.apps.listInstallations, { per_page: PAGE_SIZE }),
    );
    for (const { id, suspended_at: suspended } of installations) {
      if (stopped) break;
      // GitHub gives no token for a suspended installation.
      if (suspended) continue;
      try {
        // A missed push may have been one that changed which repos are meta repos.
        runtime.invalidate(id);
        const client = await within(() => clientFor(id));
        const metaRepos = await within(async () => (await runtime.indexFor(id)).metaRepos());
        for (const { repo } of metaRepos) {
          if (stopped) break;
          try {
            const { issue } = await within(() => findOpenRelease(client, repo));
            tasks.push(enqueue(client, keyFor(repo, issue.number)));
          } catch (error) {
            if (!(error instanceof NoOpenReleaseError)) {
              failed(`finding the release of ${repo}`)(error);
            }
          }
        }
      } catch (error) {
        failed(`installation ${id}`)(error);
      }
    }
    // Waited for, so that a slow tick cannot pile its releases up behind themselves.
    await Promise.all(tasks);
    logger.debug(`Reconcile: finished, ${tasks.length} open release(s)`);
  }

  async function run(): Promise<void> {
    await tick().catch(failed('listing the installations'));
    if (!stopped) timer = setTimeout(() => void run(), intervalMs);
  }
  void run();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
