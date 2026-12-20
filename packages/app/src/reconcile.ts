/**
 * The scheduled reconcile (#59): webhooks get missed, so while a release is open it is refreshed,
 * its deploy runs are synced and its passed gates recorded (#55), at startup and then once every
 * interval, as the bot. All are idempotent, so a current record gets no writes. It keeps no
 * state: what is open is read from GitHub each time.
 */
import {
  findOpenRelease,
  NoOpenReleaseError,
  type GitHubClient,
  type Logger,
} from '@mishka-release/core';
import { withDeadline } from './deadline.js';
import { describeError } from './describe.js';
import { recordGatesAsBot } from './handlers/issues.js';
import { refreshAsBot } from './handlers/push.js';
import { syncAsBot } from './handlers/workflow-run.js';
import type { ReleaseQueue } from './queue.js';
import type { ClientFor } from './registry.js';
import { answerWaitingDeploys } from './waiting-deploys.js';
import { keyFor, type Runtime } from './runtime.js';
import { HANDLER_TIMEOUT_MS } from './server.js';

const PAGE_SIZE = 100;
/** How many releases one tick works on at once, so that it does not use up the rate limit. */
export const DEFAULT_RECONCILE_CONCURRENCY = 4;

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
  /** At most this many releases are reconciled at once; four by default. */
  concurrency?: number;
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
  installationId: number,
): Promise<void> {
  const gone = () =>
    runtime.logger.info(`${key}: the release is no longer open; nothing was reconciled`);
  const loaded = await runtime.load(client, key);
  if (!loaded) return gone();
  signal.throwIfAborted();
  let rev: number | undefined;
  try {
    ({ rev } = await refreshAsBot(runtime, { client, key, loaded, signal }));
  } catch (error) {
    if (signal.aborted) throw error;
    // Close and the protection rule read the deploy records: they must not wait for a refresh.
    runtime.logger.error(`Reconcile: ${key} refresh failed: ${describeError(error)}`);
  }
  // A sync refuses a release whose manifest the issue no longer holds, and after a failure
  // there is no telling what was written.
  const current = rev === loaded.release.manifest.rev ? loaded : await runtime.load(client, key);
  if (!current) return gone();
  signal.throwIfAborted();
  await syncAsBot(runtime, { client, key, loaded: current, signal });
  signal.throwIfAborted();
  // A missed issue edit: the last tick may never have been looked at (#55).
  try {
    const latest = await runtime.load(client, key);
    if (!latest) return gone();
    signal.throwIfAborted();
    await recordGatesAsBot(runtime, { client, key, loaded: latest, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    runtime.logger.error(`Reconcile: ${key} gates failed: ${describeError(error)}`);
  }
  // A missed protection request: the job still waits, and GitHub does not send it again (#148).
  // Last, so that the answer is taken from the record as it now stands.
  try {
    const latest = await runtime.load(client, key);
    if (!latest) return gone();
    signal.throwIfAborted();
    await answerWaitingDeploys(runtime, { client, key, loaded: latest, installationId, signal });
  } catch (error) {
    if (signal.aborted) throw error;
    runtime.logger.error(`Reconcile: ${key} waiting deploys failed: ${describeError(error)}`);
  }
}

/** Runs what it is given, at most `max` at a time, in the order given. */
function limit(max: number): (work: () => Promise<void>) => Promise<void> {
  let free = max;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (free > 0) free -= 1;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      await work();
    } finally {
      // The slot passes straight to the next in line, so that nothing gets in ahead of it.
      const next = waiting.shift();
      if (next) next();
      else free += 1;
    }
  };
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
  concurrency = DEFAULT_RECONCILE_CONCURRENCY,
  timeoutMs = HANDLER_TIMEOUT_MS,
}: ReconcileOptions): () => void {
  // With no slot, a tick would never finish.
  if (!(Number.isSafeInteger(concurrency) && concurrency >= 1)) {
    throw new Error(`Not a usable concurrency: ${concurrency}.`);
  }
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  const failed = (what: string) => (error: unknown) =>
    logger.error(`Reconcile: ${what} failed: ${describeError(error)}`);
  /** So that a read that never answers cannot end the schedule. */
  const within = <T>(work: () => Promise<T>) => withDeadline(timeoutMs, work);

  const reconcile = (client: GitHubClient, key: string, installationId: number) =>
    queue.run(key, async () => {
      if (stopped) return;
      await withDeadline(timeoutMs, (signal) =>
        reconcileRelease(runtime, client, key, signal, installationId),
      );
    });

  /** Queues every open release, and settles when all of them have been reconciled. */
  async function tick(): Promise<void> {
    const tasks: Promise<void>[] = [];
    // A slot is taken before the release's turn in the queue, never inside it, so that a
    // release waiting for one does not hold up its webhooks.
    const inSlot = limit(concurrency);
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
            const key = keyFor(repo, issue.number);
            tasks.push(inSlot(() => reconcile(client, key, id)).catch(failed(key)));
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
