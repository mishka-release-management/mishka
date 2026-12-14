/** An error as the App logs it: what it was, and nothing shaped like a secret. */

/** Redacted from an error, along with the secrets the caller names. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /(?:gh[pousr]|github_pat)_[\w.-]+/g,
  /sha256=[0-9a-f]+/g,
];
const MAX_ERROR_LENGTH = 500;

export function describeError(error: unknown, secrets: readonly string[] = []): string {
  let text: string;
  try {
    // Never the stack or the cause, which carry whatever the thrower had at hand.
    text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  } catch {
    return 'an error that cannot be printed';
  }
  for (const shape of SECRET_SHAPES) text = text.replace(shape, '[REDACTED]');
  return secrets
    .reduce((result, secret) => result.replaceAll(secret, '[REDACTED]'), text)
    .replace(/\p{Cc}+/gu, ' ')
    .slice(0, MAX_ERROR_LENGTH);
}
