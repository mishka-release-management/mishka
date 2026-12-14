import { execFile } from 'node:child_process';
import { GitHubAuthError } from './errors.js';

/**
 * Supplies the token for requests. It is asked before every request, so a strategy whose
 * tokens expire (App installations, #52) can refresh them without callers changing.
 */
export interface AuthStrategy {
  token(): Promise<string>;
  /**
   * Only for strategies that can renew: drops `rejected`, or whatever is cached, so that the
   * next `token()` is a new one. With it, the client retries a request once after a 401.
   */
  invalidate?(rejected?: string): void;
  /** Set for a JWT, which GitHub accepts only as a bearer token. */
  scheme?: 'bearer';
}

/** Resolves with the standard output of `gh auth token`. */
export type GhRunner = () => Promise<string>;

export interface SelfManagedAuthOptions {
  env?: Record<string, string | undefined>;
  runGh?: GhRunner;
}

/** No token, for the few endpoints that need none, such as the App manifest conversion. */
export const anonymousAuth: AuthStrategy = { token: async () => '' };

const GH_TIMEOUT_MS = 5000;

const runGhAuthToken: GhRunner = () =>
  new Promise((resolve, reject) => {
    execFile('gh', ['auth', 'token'], { timeout: GH_TIMEOUT_MS }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

/** The user's own token: `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. */
export function selfManagedTokenAuth(options: SelfManagedAuthOptions = {}): AuthStrategy {
  const { env = process.env, runGh = runGhAuthToken } = options;
  let resolved: Promise<string> | undefined;

  async function resolveToken(): Promise<string> {
    const fromEnv = env['GH_TOKEN']?.trim() || env['GITHUB_TOKEN']?.trim();
    if (fromEnv) return fromEnv;

    // What gh printed or why it failed is dropped: it could contain a credential.
    const fromGh = (await runGh().catch(() => '')).trim();
    if (fromGh) return fromGh;

    throw new GitHubAuthError('No GitHub token found. Set GH_TOKEN or run "gh auth login".');
  }

  return { token: () => (resolved ??= resolveToken()) };
}
