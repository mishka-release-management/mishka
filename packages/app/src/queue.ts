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
  /** Work that is accepted but whose keys are not known yet, by what it is called. */
  readonly #holds = new Set<{ name: string }>();
  #idle: (() => void)[] = [];

  /** The number of keys with a task running or waiting. */
  get size(): number {
    return this.#tails.size;
  }

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const result = (this.#tails.get(key) ?? Promise.resolve()).then(task);
    // A failed task does not block the next one.
    const tail: Promise<void> = result.then(ignore, ignore).then(() => {
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
      this.#checkIdle();
    });
    this.#tails.set(key, tail);
    return result;
  }

  /**
   * Keeps the queue from being idle for work that is not queued yet, such as a delivery whose
   * releases are still being looked up. Call the returned function once that work is queued, or
   * dropped; a second call does nothing.
   */
  hold(name: string): () => void {
    const held = { name };
    this.#holds.add(held);
    return () => {
      this.#holds.delete(held);
      this.#checkIdle();
    };
  }

  /** The keys with a task running or waiting, then the names of what is held. */
  pending(): string[] {
    return [...this.#tails.keys(), ...[...this.#holds].map(({ name }) => name)];
  }

  /** Resolves once no task is running or waiting and nothing is held. */
  idle(): Promise<void> {
    return new Promise((resolve) => {
      this.#idle.push(resolve);
      this.#checkIdle();
    });
  }

  #checkIdle(): void {
    if (this.#tails.size > 0 || this.#holds.size > 0) return;
    for (const resolve of this.#idle.splice(0)) resolve();
  }
}
