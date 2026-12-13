/** A mistake in how a command was run. Exits with code 1. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

/** A check that did not pass, after its problems are printed. Exits with code 1. */
export class ValidationError extends Error {
  override readonly name = 'ValidationError';
}
