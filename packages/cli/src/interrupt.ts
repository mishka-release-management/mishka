/** Passing Ctrl-C on to a command that writes, so that it can stop and say how to carry on. */
import { CloseFailedError, UnpostedEventsError } from '@mishka-release/core';
import type { CliContext } from './context.js';
import { InterruptedError } from './errors.js';

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Runs `work` with a signal that aborts on Ctrl-C, SIGTERM or SIGHUP. When stopped, when an
 * operation of close or cancel failed, or after a GitHub error that may have left things partly
 * written, the message ends with `again`.
 */
export async function interruptible<Result>(
  { signals }: Pick<CliContext, 'signals'>,
  again: string,
  work: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  for (const name of SIGNALS) signals.on(name, stop);
  try {
    return await work(controller.signal);
  } catch (error) {
    // The events that were not recorded are only in this error, so it is never replaced.
    if (controller.signal.aborted && !(error instanceof UnpostedEventsError)) {
      throw new InterruptedError(`Stopped. ${again}`);
    }
    if (error instanceof CloseFailedError) {
      const reason = error.message.replace(/\.$/, '');
      throw Object.assign(new Error(`Failed at ${error.operation}: ${reason}. ${again}`), {
        exitCode: error.exitCode,
      });
    }
    if ((error as { exitCode?: number }).exitCode === 2) {
      (error as Error).message += `\n${again}`;
    }
    throw error;
  } finally {
    for (const name of SIGNALS) signals.off(name, stop);
  }
}
