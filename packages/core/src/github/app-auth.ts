/**
 * App mode: the App signs a short-lived JWT with its private key and exchanges it for an
 * installation token, so that every request acts as the App's bot (#52). The key, the JWT and
 * the token are secrets: none of them appears in an error, a log or an error's `cause`.
 */
import { createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import type { Logger } from '../logger.js';
import { repoParams } from './adapters/params.js';
import type { AuthStrategy } from './auth.js';
import { createGitHubClient, type GitHubClient } from './client.js';
import { GitHubApiError, GitHubAuthError } from './errors.js';

/** The JWT is dated this far back, so that a fast clock here does not put it in the future. */
const JWT_BACKDATE_SECONDS = 60;
/** GitHub accepts at most ten minutes. */
const JWT_LIFETIME_SECONDS = 9 * 60;
/** A cached installation token is replaced once it has this little left. */
const RENEWAL_MARGIN_MS = 5 * 60 * 1000;

const CHECK_KEY = "check the server clock and the App's private key";

export interface AppCredentials {
  appId: number | string;
  /**
   * PEM. Newlines may be written as `\n`, and one pair of quotes may surround it, as `.env`
   * stores the key: `docker run --env-file` passes those quotes on as part of the value.
   */
  privateKey: string;
  /** Milliseconds since the epoch; replaces `Date.now`, for tests. */
  now?: () => number;
}

export interface AppClientOptions {
  logger?: Logger;
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof globalThis.fetch;
  /** `false` sends requests without pacing or retries, for tests with many writes. */
  throttle?: boolean;
}

export interface AppInstallationAuthOptions extends AppCredentials, AppClientOptions {
  installationId: number;
}

/** The key as PEM: without surrounding quotes, and then with its newlines written out. */
function pemOf(privateKey: string): string {
  const unquoted = privateKey.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  return unquoted.replaceAll('\\n', '\n');
}

/** Checks the credentials once, and returns a function that signs a fresh JWT with them. */
function jwtSigner({ appId, privateKey, now = Date.now }: AppCredentials): () => string {
  const issuer = String(appId);
  // Not quoted back: a mixed-up `.env` could put the key where the ID belongs.
  if (!/^[1-9]\d*$/.test(issuer)) throw new GitHubAuthError('The App ID must be a number.');

  let key: KeyObject | undefined;
  try {
    key = createPrivateKey(pemOf(privateKey));
  } catch {
    // Nothing from the failure is kept: it is about the key.
  }
  if (key?.asymmetricKeyType !== 'rsa') {
    throw new GitHubAuthError(`The private key of App ${issuer} is not an RSA private key in PEM.`);
  }
  const signingKey = key;

  const encode = (part: object): string => Buffer.from(JSON.stringify(part)).toString('base64url');

  return () => {
    const seconds = Math.floor(now() / 1000);
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iat: seconds - JWT_BACKDATE_SECONDS,
      exp: seconds + JWT_LIFETIME_SECONDS,
      iss: issuer,
    })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(signingKey, 'base64url');
    return `${unsigned}.${signature}`;
  };
}

/** The JWT that identifies the App itself, valid for nine minutes. */
export function appJwt(credentials: AppCredentials): string {
  return jwtSigner(credentials)();
}

/**
 * Authenticates as the App itself, which only the App endpoints accept, such as those behind
 * `installationForRepo` and `appBotLogin`. Every request gets a fresh JWT.
 */
export function appJwtAuth(credentials: AppCredentials): AuthStrategy {
  const sign = jwtSigner(credentials);
  return { scheme: 'bearer', token: async () => sign() };
}

function appClient(auth: AuthStrategy, options: AppClientOptions): Promise<GitHubClient> {
  const { logger, fetch, throttle } = options;
  return createGitHubClient({
    auth,
    ...(logger ? { logger } : {}),
    ...(fetch ? { fetch } : {}),
    ...(throttle === undefined ? {} : { throttle }),
  });
}

/**
 * Says which App request failed, keeping what GitHub or the network said. The client that sent
 * the request has already redacted that text.
 */
function appError(error: unknown, failed: string, hints: Record<number, string> = {}): unknown {
  if (!(error instanceof GitHubApiError)) return error;
  const { message, status, rateLimit, network } = error;
  const answered = !network && status !== undefined;
  const hint = answered && !rateLimit ? hints[status] : undefined;
  return new GitHubApiError(
    `${failed}${answered ? ` (HTTP ${status})` : ''}: ${message}${hint ? ` (${hint})` : ''}`,
    {
      ...(answered ? { status } : {}),
      ...(rateLimit ? { rateLimit } : {}),
      network,
    },
  );
}

const InstallationToken = z.object({
  token: z.string().regex(/^\S+$/),
  expires_at: z.iso.datetime({ offset: true }),
});

/**
 * Authenticates as one installation of the App: what acts as `<slug>[bot]`. The token is
 * cached, shared by concurrent requests, and renewed five minutes before it expires or after
 * GitHub rejects it.
 */
export function appInstallationAuth(options: AppInstallationAuthOptions): AuthStrategy {
  const { installationId, now = Date.now } = options;
  const jwtAuth = appJwtAuth(options);
  const who = `App ${options.appId}, installation ${installationId}`;

  let client: Promise<GitHubClient> | undefined;
  let cached: { token: string; expiresAt: number } | undefined;
  let pending: Promise<string> | undefined;

  async function exchange(): Promise<string> {
    const jwtClient = await (client ??= appClient(jwtAuth, options));
    let data: unknown;
    try {
      ({ data } = await jwtClient.rest.apps.createInstallationAccessToken({
        installation_id: installationId,
      }));
    } catch (error) {
      throw appError(error, `GitHub did not issue an installation token for ${who}`, {
        401: CHECK_KEY,
        404: 'is the App still installed?',
      });
    }
    const parsed = InstallationToken.safeParse(data);
    if (!parsed.success) {
      throw new GitHubApiError(`GitHub's answer has no usable installation token for ${who}.`);
    }
    cached = { token: parsed.data.token, expiresAt: Date.parse(parsed.data.expires_at) };
    return cached.token;
  }

  return {
    async token() {
      if (cached && cached.expiresAt - now() > RENEWAL_MARGIN_MS) return cached.token;
      pending ??= exchange().finally(() => {
        pending = undefined;
      });
      return pending;
    },
    // Several requests can be rejected with the same old token; only the first one to say so
    // drops it, and the rest share its replacement.
    invalidate(rejected) {
      if (rejected === undefined || cached?.token === rejected) cached = undefined;
    },
  };
}

/** The ID of the App's installation that covers `repo`. Needs an `appJwtAuth` client. */
export async function installationForRepo(jwtClient: GitHubClient, repo: string): Promise<number> {
  const { data } = await jwtClient.rest.apps.getRepoInstallation(repoParams(repo));
  return data.id;
}

/** The login the App writes as, `<slug>[bot]`. Needs an `appJwtAuth` client. */
export async function appBotLogin(jwtClient: GitHubClient): Promise<string> {
  const { data } = await jwtClient.rest.apps.getAuthenticated();
  if (!data?.slug) throw new GitHubApiError("GitHub's answer has no App slug.");
  return `${data.slug}[bot]`;
}

/**
 * A client that acts as the App's bot in `repo`, built from `MISHKA_APP_ID` and
 * `MISHKA_PRIVATE_KEY`, which `mishka app create` writes.
 */
export async function appClientFromEnv(
  env: Record<string, string | undefined>,
  { repo, now, ...options }: AppClientOptions & { repo: string; now?: () => number },
): Promise<GitHubClient> {
  const appId = env['MISHKA_APP_ID']?.trim();
  const privateKey = env['MISHKA_PRIVATE_KEY']?.trim();
  if (!appId || !privateKey) {
    const missing = [!appId && 'MISHKA_APP_ID', !privateKey && 'MISHKA_PRIVATE_KEY'];
    throw new GitHubAuthError(`App mode needs ${missing.filter(Boolean).join(' and ')}.`);
  }
  const credentials = { appId, privateKey, ...(now ? { now } : {}) };
  const jwtClient = await appClient(appJwtAuth(credentials), options);

  let installationId: number;
  try {
    installationId = await installationForRepo(jwtClient, repo);
  } catch (error) {
    throw appError(error, `Found no installation of App ${appId} for ${repo}`, {
      401: CHECK_KEY,
      404: 'is the App installed on the repository?',
    });
  }

  return appClient(appInstallationAuth({ ...credentials, ...options, installationId }), options);
}
