/** Private keys, JWTs, GitHub tokens, and credentials in a URL or an authorization header. */
const SECRETS =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bgh[a-z]_[\w.-]+|\bgithub_pat_\w+|(?<=:\/\/)[^\s/@]+(?=@)|(?<=\b(?:bearer|token) )[\w.-]{16,}/gi;

/** `text` without anything that looks like a credential, for text that goes into an issue. */
export const redact = (text: string) => text.replace(SECRETS, '[REDACTED]');
