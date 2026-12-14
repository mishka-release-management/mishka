const MAX_DELIVERIES = 10_000;
const DELIVERY_TTL_MS = 24 * 60 * 60 * 1000;

export interface DeliveryLogOptions {
  max?: number;
  ttlMs?: number;
  /** Milliseconds since the epoch; replaces `Date.now`, for tests. */
  now?: () => number;
}

/**
 * The delivery IDs accepted lately, so that a redelivery is ignored. It is memory only: a
 * restart forgets, which is safe because every handler is idempotent.
 */
export class DeliveryLog {
  readonly #max: number;
  readonly #ttlMs: number;
  readonly #now: () => number;
  /** ID to the time it was accepted, least recently used first. */
  readonly #accepted = new Map<string, number>();

  constructor({ max = MAX_DELIVERIES, ttlMs = DELIVERY_TTL_MS, now = Date.now } = {}) {
    this.#max = max;
    this.#ttlMs = ttlMs;
    this.#now = now;
  }

  /** Records `id` as accepted. Returns false, and records nothing new, for a duplicate. */
  accept(id: string): boolean {
    const now = this.#now();
    const acceptedAt = this.#accepted.get(id);
    const duplicate = acceptedAt !== undefined && now - acceptedAt < this.#ttlMs;

    // Re-inserting moves the ID to the recently used end. A duplicate keeps its first time.
    this.#accepted.delete(id);
    this.#accepted.set(id, duplicate ? acceptedAt : now);
    if (this.#accepted.size > this.#max) {
      this.#accepted.delete(this.#accepted.keys().next().value!);
    }
    return !duplicate;
  }
}
