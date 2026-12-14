/** Where to create the organization the sandbox goes in: GitHub has no API for it. */
export const NEW_ORG_URL = 'https://github.com/account/organizations/new';

/** The sandbox cannot be set up as asked. Nothing was written. */
export class SandboxError extends Error {
  override readonly name = 'SandboxError';
}
