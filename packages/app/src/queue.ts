/** The queue key of one release: its meta repo (`owner/name`) and release issue number. */
export function releaseKey(metaRepo: string, issueNumber: number): string {
  // GitHub repository names are not case-sensitive.
  return `${metaRepo.toLowerCase()}#${issueNumber}`;
}

const ignore = (): void => {};

/**
 * Runs the tasks of one release one at a time, in the order they arrived; those of different
 * releases run in parallel. It is memory only, so it covers one replica.
 */
export class ReleaseQueue {
  /** For each busy key, a promise that settles when its last task has, and never rejects. */
  readonly #tails = new Map<string, Promise<void>>();

  /** The number of keys with a task running or waiting. */
  get size(): number {
    return this.#tails.size;
  }

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.#tails.get(key) ?? Promise.resolve()).then(task);
    // A failed task does not block the next one.
    const tail: Promise<void> = result.then(ignore, ignore).then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
    });
    this.#tails.set(key, tail);
    return result;
  }
}
