/** A mistake in how a command was run. Exits with code 1. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}
