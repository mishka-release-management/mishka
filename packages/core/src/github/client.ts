import { AsyncLocalStorage } from 'node:async_hooks';
import { Octokit } from '@octokit/core';
import { paginateRest, type PaginateInterface } from '@octokit/plugin-paginate-rest';
import { restEndpointMethods, type Api } from '@octokit/plugin-rest-endpoint-methods';
import { throttling } from '@octokit/plugin-throttling';
import { noopLogger, type Logger } from '../logger.js';
import { selfManagedTokenAuth, type AuthStrategy } from './auth.js';
import { toGitHubError } from './errors.js';

/** A rate-limited request is retried at most this many times. */
const MAX_RATE_LIMIT_RETRIES = 1;
/** A primary rate limit is waited out only when it resets within this many seconds. */
const MAX_PRIMARY_LIMIT_WAIT_SECONDS = 60;
/**
 * Redacted by shape, even from a client that never sent them (#52): private keys, an App's JWTs
 * and GitHub tokens.
 */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /(?:gh[pousr]|github_pat)_[\w.-]+/g,
];

export interface CallCounts {
  rest: number;
  graphql: number;
}

export interface GitHubClient {
  /** Typed REST endpoint methods, such as `rest.pulls.list`. */
  rest: Api['rest'];
  /** Follows REST pagination; every page is a counted request. */
  paginate: PaginateInterface;
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
  /** Text that `postComment` ends every comment with, such as how a release command was run. */
  readonly commentNote?: string;
  /** Requests sent so far, retries included. */
  readonly calls: Readonly<CallCounts>;
  /** Logs the totals at debug level. Call it when a command finishes. */
  reportCallBudget(): void;
  /**
   * The same client, sharing its auth, throttle and call counts, that throws `AbortError` before
   * sending any request that writes once `signal` is aborted. Reads still go through, and a
   * request already in flight is not cancelled (#138).
   */
  withSignal(signal: AbortSignal): GitHubClient;
}

/** Whether a GraphQL document changes anything. A query is a read. */
function writesGraphql(query: string): boolean {
  return /(^|[\s}])mutation\b/.test(query.replace(/#[^\n]*/g, ''));
}

function abortError(): Error {
  return new DOMException('The release run was cancelled before this write', 'AbortError');
}

/**
 * Runs every function reached through `target` with `signal` in scope, wherever it awaits, so
 * that the request hook can tell which client a request came through.
 */
function scoped<T extends object>(
  target: T,
  signal: AbortSignal,
  store: AsyncLocalStorage<AbortSignal>,
): T {
  return new Proxy(target, {
    get(object, property, receiver) {
      const value: unknown = Reflect.get(object, property, receiver);
      if (typeof value === 'function') {
        return new Proxy(scopedMembers(value, signal, store), {
          apply: (fn, _this, args: unknown[]) =>
            store.run(signal, () => Reflect.apply(fn as never, object, args) as unknown),
        });
      }
      if (typeof value === 'object' && value !== null) return scoped(value, signal, store);
      return value;
    },
  });
}

/** Endpoint methods carry members, such as `endpoint`, that are read through the proxy too. */
function scopedMembers<T extends object>(
  fn: T,
  signal: AbortSignal,
  store: AsyncLocalStorage<AbortSignal>,
): T {
  return new Proxy(fn, {
    get(object, property) {
      const value: unknown = Reflect.get(object, property);
      return typeof value === 'object' && value !== null ? scoped(value, signal, store) : value;
    },
  });
}

/** `client` as `withSignal` returns it, or `client` itself when there is no signal. */
export function bindSignal(client: GitHubClient, signal?: AbortSignal): GitHubClient {
  return signal ? client.withSignal(signal) : client;
}

export interface GitHubClientOptions {
  /** Defaults to self-managed mode: the user's own token. */
  auth?: AuthStrategy;
  logger?: Logger;
  /** Replaces the global `fetch`, for tests. */
  fetch?: typeof globalThis.fetch;
  /** `false` sends requests without pacing or retries, for tests with many writes. */
  throttle?: boolean;
}

/**
 * The one way Mishka builds a GitHub client. It fails here, rather than on the first request,
 * when no token is available.
 */
export async function createGitHubClient(options: GitHubClientOptions = {}): Promise<GitHubClient> {
  const { auth = selfManagedTokenAuth(), logger = noopLogger } = options;
  const calls: CallCounts = { rest: 0, graphql: 0 };
  const tokens = new Set<string>();
  /** The signal of the `withSignal` client a call came through, if any. */
  const scope = new AsyncLocalStorage<AbortSignal>();
  /**
   * The signal of each request, found where the request is made. The throttle runs the request
   * from its own queue, where `scope` is not the caller's, so the signal is carried by the
   * request itself for the checks that follow it, such as before a retry.
   */
  const signals = new WeakMap<object, AbortSignal>();

  /** Throws `AbortError` for a request that writes once its client's signal is aborted. */
  function refuseIfCancelled(requestOptions: {
    method: string;
    url: string;
    [key: string]: unknown;
  }): void {
    const signal = signals.get(requestOptions) ?? scope.getStore();
    if (!signal?.aborted) return;
    const isGraphql = requestOptions.method === 'POST' && requestOptions.url === '/graphql';
    const query = requestOptions['query'];
    const writes = isGraphql
      ? typeof query !== 'string' || writesGraphql(query)
      : requestOptions.method !== 'GET' && requestOptions.method !== 'HEAD';
    if (writes) throw abortError();
  }

  const redact = (text: string): string =>
    [...tokens, ...SECRET_SHAPES].reduce<string>(
      (result, secret) => result.replaceAll(secret, '[REDACTED]'),
      text,
    );

  async function currentToken(): Promise<string> {
    const token = await auth.token();
    if (token) tokens.add(token);
    return token;
  }

  await currentToken();

  // Registered ahead of the throttling plugin so that it sits inside the throttle's retry
  // loop: it runs, and counts, once for every attempt.
  function authAndCount(octokit: Octokit): void {
    octokit.hook.wrap('request', async (request, requestOptions) => {
      const isGraphql = requestOptions.method === 'POST' && requestOptions.url === '/graphql';
      refuseIfCancelled(requestOptions);
      const send = async (token: string) => {
        // An empty token is `anonymousAuth`: the request is sent without credentials.
        if (token) requestOptions.headers.authorization = `${auth.scheme ?? 'token'} ${token}`;
        calls[isGraphql ? 'graphql' : 'rest'] += 1;
        return request(requestOptions);
      };

      // Outside the `try`: a 401 while fetching a token is not the request being rejected.
      const token = await currentToken();
      try {
        return await send(token);
      } catch (error) {
        if (!auth.invalidate || (error as { status?: number }).status !== 401) throw error;
        // Safe for writes too: GitHub rejects a bad token before it acts on the request.
        auth.invalidate(token);
        return send(await currentToken());
      }
    });
  }

  function retry(limit: string, retryAfter: number, request: object, retryCount: number): boolean {
    if (retryCount >= MAX_RATE_LIMIT_RETRIES) return false;
    const { method, url } = request as { method: string; url: string };
    logger.warn(redact(`GitHub ${limit} rate limit on ${method} ${url}; waiting ${retryAfter}s`));
    return true;
  }

  const log = {
    debug: () => {},
    info: () => {},
    warn: (message: string) => logger.warn(redact(message)),
    error: (message: string) => logger.error(redact(message)),
  };

  const MishkaOctokit = Octokit.plugin(authAndCount, restEndpointMethods, paginateRest, throttling);
  const octokit = new MishkaOctokit({
    userAgent: 'mishka',
    log,
    request: { log, ...(options.fetch ? { fetch: options.fetch } : {}) },
    throttle: {
      enabled: options.throttle ?? true,
      onSecondaryRateLimit: (retryAfter, request, _octokit, retryCount) =>
        retry('secondary', retryAfter, request, retryCount),
      // retryAfter is the time until reset plus one second of margin, added by the plugin.
      onRateLimit: (retryAfter, request, _octokit, retryCount) =>
        retryAfter <= MAX_PRIMARY_LIMIT_WAIT_SECONDS + 1 &&
        retry('primary', retryAfter, request, retryCount),
    },
  });

  // Registered after the plugins, so it only sees what is left once retries are over.
  octokit.hook.wrap('request', async (request, requestOptions) => {
    // Outermost, so still in the caller's scope: the first attempt is checked here, and the
    // inner hook finds the signal again for a retry.
    const signal = scope.getStore();
    if (signal) signals.set(requestOptions, signal);
    refuseIfCancelled(requestOptions);
    try {
      return await request(requestOptions);
    } catch (error) {
      throw toGitHubError(error, redact);
    }
  });

  const client: GitHubClient = {
    rest: octokit.rest,
    paginate: octokit.paginate,
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      try {
        return await octokit.graphql<T>(query, variables);
      } catch (error) {
        // GraphQL response errors are raised after the request hooks have run.
        throw toGitHubError(error, redact);
      }
    },
    calls,
    reportCallBudget() {
      logger.debug(`github calls: rest=${calls.rest} graphql=${calls.graphql}`);
    },
    // Of `this`, not of `client`: a copy that adds to the client, such as a `commentNote`, keeps it.
    withSignal(this: GitHubClient, signal) {
      return scoped(this, signal, scope);
    },
  };
  return client;
}
