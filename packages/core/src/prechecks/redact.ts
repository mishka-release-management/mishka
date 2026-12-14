/** GitHub tokens, and credentials written into a URL or an authorization header. */
const SECRETS =
  /\bgh[a-z]_[\w.-]+|\bgithub_pat_\w+|(?<=:\/\/)[^\s/@]+(?=@)|(?<=\b(?:bearer|token) )[\w.-]{16,}/gi;

/** `text` without anything that looks like a credential, for text that goes into an issue. */
export const redact = (text: string) => text.replace(SECRETS, '[REDACTED]');
