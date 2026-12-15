import { execFile } from 'node:child_process';
import { Octokit } from '@octokit/core';
import { paginateRest, type PaginateInterface } from '@octokit/plugin-paginate-rest';
import { restEndpointMethods, type Api } from '@octokit/plugin-rest-endpoint-methods';
import { throttling } from '@octokit/plugin-throttling';

/** Exit code for GitHub API and auth errors. */
const GITHUB_EXIT_CODE = 2;
const GH_TIMEOUT_MS = 5000;
/** A rate-limited request is retried once, and only when the wait is short. */
const MAX_WAIT_SECONDS = 61;

export class GitHubAuthError extends Error {
  override name = 'GitHubAuthError';
  readonly exitCode = GITHUB_EXIT_CODE;
}

export class GitHubApiError extends Error {
  override name = 'GitHubApiError';
  readonly exitCode = GITHUB_EXIT_CODE;
  /** HTTP status, when GitHub gave one. */
  readonly status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export interface GitHubClient {
  /** Typed REST endpoint methods, such as `rest.pulls.list`. */
  rest: Api['rest'];
  /** Follows REST pagination. */
  paginate: PaginateInterface;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

export interface GitHubClientOptions {
  /** Defaults to `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. */
  token?: () => Promise<string>;
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof globalThis.fetch;
  /** `false` sends requests without pacing or retries, for tests with many writes. */
  throttle?: boolean;
  /** Where rate-limit warnings go. Defaults to stderr. */
  warn?: (message: string) => void;
}

/** Redacted by shape, even when never sent: private keys, JWTs and GitHub tokens. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /(?:gh[pousr]|github_pat)_[\w.-]+/g,
];

function ghAuthToken(): Promise<string> {
  return new Promise((resolve) => {
    // What gh printed or why it failed is dropped: it could contain a credential.
    execFile('gh', ['auth', 'token'], { timeout: GH_TIMEOUT_MS }, (error, stdout) =>
      resolve(error ? '' : stdout),
    );
  });
}

/** The user's own token: `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. */
export async function findToken(
  env: Record<string, string | undefined> = process.env,
  runGh: () => Promise<string> = ghAuthToken,
): Promise<string> {
  const token = env['GH_TOKEN']?.trim() || env['GITHUB_TOKEN']?.trim() || (await runGh()).trim();
  if (!token)
    throw new GitHubAuthError('No GitHub token found. Set GH_TOKEN or run "gh auth login".');
  return token;
}

/** Turns anything Octokit throws into a `GitHubApiError` whose message holds no token. */
function toApiError(error: unknown, redact: (text: string) => string): Error {
  if (error instanceof GitHubAuthError || error instanceof GitHubApiError) return error;
  const failure = (error ?? {}) as {
    message?: string;
    status?: number;
    cause?: { cause?: { code?: string } };
  };
  // Node leaves the message empty when every address of a host refuses; the code still says why.
  const message = failure.message || failure.cause?.cause?.code || String(error);
  return new GitHubApiError(redact(message), failure.status);
}

/** Builds the client. Fails here, rather than on the first request, when there is no token. */
export async function createGitHubClient(options: GitHubClientOptions = {}): Promise<GitHubClient> {
  const {
    token = () => findToken(),
    warn = (message) => void process.stderr.write(`${message}\n`),
  } = options;
  const tokens = new Set<string>();
  const redact = (text: string): string =>
    [...tokens, ...SECRET_SHAPES].reduce<string>(
      (result, secret) => result.replaceAll(secret, '[REDACTED]'),
      text,
    );

  const first = await token();
  tokens.add(first);

  const retry = (limit: string, wait: number, request: object, count: number): boolean => {
    if (count >= 1) return false;
    const { method, url } = request as { method: string; url: string };
    warn(redact(`GitHub ${limit} rate limit on ${method} ${url}; waiting ${wait}s`));
    return true;
  };
  const log = {
    debug: () => {},
    info: () => {},
    warn: (message: string) => warn(redact(message)),
    error: (message: string) => warn(redact(message)),
  };

  const SandboxOctokit = Octokit.plugin(restEndpointMethods, paginateRest, throttling);
  const octokit = new SandboxOctokit({
    userAgent: 'mishka-sandbox',
    auth: first,
    log,
    request: { log, ...(options.fetch ? { fetch: options.fetch } : {}) },
    throttle: {
      enabled: options.throttle ?? true,
      onSecondaryRateLimit: (wait, request, _octokit, count) =>
        retry('secondary', wait, request, count),
      onRateLimit: (wait, request, _octokit, count) =>
        wait <= MAX_WAIT_SECONDS && retry('primary', wait, request, count),
    },
  });

  // Registered after the plugins, so it only sees what is left once retries are over.
  octokit.hook.wrap('request', async (request, requestOptions) => {
    try {
      return await request(requestOptions);
    } catch (error) {
      throw toApiError(error, redact);
    }
  });

  return {
    rest: octokit.rest,
    paginate: octokit.paginate,
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      try {
        return await octokit.graphql<T>(query, variables);
      } catch (error) {
        throw toApiError(error, redact);
      }
    },
  };
}
