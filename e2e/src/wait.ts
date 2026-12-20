/**
 * Waits for asynchronous effects by polling. A wait never just sleeps: it reads until the
 * condition holds, or fails with what it last read.
 */

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export interface WaitOptions {
  /** What is being waited for, for the failure message. */
  what: string;
  timeoutMs: number;
  intervalMs?: number;
  clock?: Clock;
}

export class WaitTimeoutError extends Error {
  override readonly name = 'WaitTimeoutError';
}

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.slice(0, 2000);
  } catch {
    return String(value);
  }
}

/**
 * Reads `read` until `holds` is true of its value, and returns that value.
 *
 * @throws WaitTimeoutError with the last value read when the timeout passes first.
 */
export async function waitFor<T>(
  read: () => Promise<T>,
  holds: (value: T) => boolean,
  { what, timeoutMs, intervalMs = 2000, clock = realClock }: WaitOptions,
): Promise<T> {
  const deadline = clock.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const value = await read();
      if (holds(value)) return value;
      last = value;
    } catch (error) {
      last = error;
    }
    if (clock.now() >= deadline) {
      throw new WaitTimeoutError(
        `Timed out after ${timeoutMs / 1000}s waiting for ${what}. Last read: ${describe(last)}`,
      );
    }
    await clock.sleep(Math.min(intervalMs, Math.max(0, deadline - clock.now())));
  }
}

export class UnexpectedChangeError extends Error {
  override readonly name = 'UnexpectedChangeError';
}

/**
 * Watches `read` for `periodMs` and fails at the first value of which `holds` is false: for
 * steps that expect nothing to happen.
 */
export async function staysTrue<T>(
  read: () => Promise<T>,
  holds: (value: T) => boolean,
  { what, timeoutMs: periodMs, intervalMs = 2000, clock = realClock }: WaitOptions,
): Promise<void> {
  const end = clock.now() + periodMs;
  for (;;) {
    const value = await read();
    if (!holds(value)) {
      throw new UnexpectedChangeError(`Expected ${what}, but read: ${describe(value)}`);
    }
    if (clock.now() >= end) return;
    await clock.sleep(Math.min(intervalMs, Math.max(0, end - clock.now())));
  }
}
