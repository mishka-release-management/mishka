/** A mistake in how the command was run. Exits with code 1. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}
