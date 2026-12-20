/** Exit code for GitHub API and auth errors, from the MVP spec's CLI section. */
const GITHUB_EXIT_CODE = 2;

export class GitHubAuthError extends Error {
  override name = 'GitHubAuthError';
  readonly exitCode = GITHUB_EXIT_CODE;
}

export interface RateLimit {
  kind: 'primary' | 'secondary';
  /** When the primary limit resets, if GitHub said. */
  resetAt?: Date;
}

export class GitHubApiError extends Error {
  override name = 'GitHubApiError';
  readonly exitCode = GITHUB_EXIT_CODE;
  /** HTTP status, when GitHub (or the network layer) gave one. */
  readonly status: number | undefined;
  /** Set when the request failed because of a rate limit. */
  readonly rateLimit: RateLimit | undefined;
  /** True when no answer came from GitHub, so `status` is not one it sent. */
  readonly network: boolean;

  constructor(
    message: string,
    details: { status?: number; rateLimit?: RateLimit; network?: boolean } = {},
  ) {
    super(message);
    this.status = details.status;
    this.rateLimit = details.rateLimit;
    this.network = details.network ?? false;
  }
}

/** The issue was edited after the caller read it, so nothing was written. */
export class GitHubConflictError extends GitHubApiError {
  override name = 'GitHubConflictError';
  /** The `updated_at` the caller read. */
  readonly expectedUpdatedAt: string;
  /** The `updated_at` the issue has now. */
  readonly actualUpdatedAt: string;

  constructor(message: string, details: { expectedUpdatedAt: string; actualUpdatedAt: string }) {
    super(message);
    this.expectedUpdatedAt = details.expectedUpdatedAt;
    this.actualUpdatedAt = details.actualUpdatedAt;
  }
}

/** The parts of Octokit's request and GraphQL errors that are read here. */
interface OctokitFailure {
  message?: string;
  status?: number;
  /** For a failed `fetch`: its error, whose own cause says what went wrong. */
  cause?: { cause?: { code?: string } };
  response?: {
    headers?: Record<string, string | number | undefined>;
    data?: { errors?: { type?: string }[] };
  };
}

function rateLimitOf(failure: OctokitFailure): RateLimit | undefined {
  const { status, message = '', response } = failure;
  const limited = status === 403 || status === 429;
  if (limited && /\bsecondary rate\b/i.test(message)) return { kind: 'secondary' };

  const exhausted = limited && String(response?.headers?.['x-ratelimit-remaining']) === '0';
  const graphqlLimited = response?.data?.errors?.some((error) => error.type === 'RATE_LIMITED');
  if (!exhausted && !graphqlLimited) {
    // GitHub asks for a wait only when it is limiting, whatever the message says.
    const waiting = limited && response?.headers?.['retry-after'] !== undefined;
    return waiting ? { kind: 'secondary' } : undefined;
  }

  const reset = Number(response?.headers?.['x-ratelimit-reset']);
  return reset > 0 ? { kind: 'primary', resetAt: new Date(reset * 1000) } : { kind: 'primary' };
}

/**
 * Turns anything Octokit throws into a Mishka error. The original error is deliberately not
 * kept as `cause`: it carries the request, and nothing from it should reach output unredacted.
 */
export function toGitHubError(error: unknown, redact: (text: string) => string): Error {
  if (error instanceof GitHubAuthError || error instanceof GitHubApiError) return error;
  // Refused by `withSignal` before it was sent: not a failure of GitHub's.
  if (error instanceof DOMException && error.name === 'AbortError') return error;

  const failure = (error ?? {}) as OctokitFailure;
  const rateLimit = rateLimitOf(failure);
  // Node leaves the message empty when every address of a host refuses; the code still says why.
  let message = failure.message || failure.cause?.cause?.code || String(error);
  if (rateLimit) {
    const reset = rateLimit.resetAt ? `; resets at ${rateLimit.resetAt.toISOString()}` : '';
    message = `GitHub rate limit exceeded${reset}: ${message}`;
  }

  return new GitHubApiError(redact(message), {
    ...(failure.status === undefined ? {} : { status: failure.status }),
    // Octokit gives a request that never got an answer the status 500.
    ...(failure.status !== undefined && !failure.response ? { network: true } : {}),
    ...(rateLimit ? { rateLimit } : {}),
  });
}
