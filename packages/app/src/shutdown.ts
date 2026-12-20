/**
 * A clean stop (#60): on SIGTERM or SIGINT, what has been accepted is finished, within a
 * deadline, and what arrives meanwhile is told to come back. GitHub does not send a delivery
 * again by itself, so an accepted one that is cut off is lost until someone redelivers it.
 */
import type { EventEmitter } from 'node:events';
import type { Logger } from '@mishka-release/core';
import type { ReleaseQueue } from './queue.js';
import type { AppServer } from './server.js';

/** Short of the 10 seconds Docker waits, by default, before it kills. */
export const DEFAULT_SHUTDOWN_SECONDS = 8;
const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

export interface ShutdownOptions {
  server: AppServer;
  /** Stops the scheduled reconcile: no further release is started. */
  stopReconcile: () => void;
  /** The server's and the reconcile's queue. */
  queue: ReleaseQueue;
  /** How long the accepted work may take. */
  seconds: number;
  logger: Logger;
  /** Replaces `process`, where the signals arrive, for tests. */
  signals?: Pick<EventEmitter, 'on' | 'off'>;
  /** Replaces `process.exit`, for tests. */
  exit?: (code: number) => void;
}

/**
 * Listens for the signals. Exits 0 once everything accepted is done, or 1 when the deadline
 * passes or a second signal arrives first, naming what was still running. Returns a function
 * that stops listening.
 */
export function installShutdown({
  server,
  stopReconcile,
  queue,
  seconds,
  logger,
  signals = process,
  exit = (code) => process.exit(code),
}: ShutdownOptions): () => void {
  let stopping = false;
  let exited = false;

  function finish(why: string): void {
    if (exited) return;
    exited = true;
    const left = queue.pending();
    if (left.length === 0) logger.info('Shutdown: finished');
    else logger.warn(`Shutdown: ${why} with work still running: ${left.join(', ')}`);
    server.close();
    server.closeAllConnections();
    exit(left.length === 0 ? 0 : 1);
  }

  async function stop(signal: string): Promise<void> {
    if (stopping) return finish(`${signal} again, exiting now`);
    stopping = true;
    logger.info(`Shutdown: ${signal} received; finishing within ${seconds}s`);
    const received = server.drain();
    stopReconcile();
    const deadline = setTimeout(() => finish(`gave up after ${seconds}s`), seconds * 1000);
    // In this order: a request that is still being read may yet add to the queue.
    await received;
    await queue.idle();
    clearTimeout(deadline);
    finish('stopped');
  }

  const listeners = SIGNALS.map((signal) => {
    const listener = () =>
      void stop(signal).catch((error: unknown) => {
        logger.error(`Shutdown failed: ${error instanceof Error ? error.name : typeof error}`);
        exit(1);
      });
    signals.on(signal, listener);
    return () => void signals.off(signal, listener);
  });
  return () => listeners.forEach((off) => off());
}
