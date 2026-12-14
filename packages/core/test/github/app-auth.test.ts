import { generateKeyPairSync, verify } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  appBotLogin,
  appClientFromEnv,
  appInstallationAuth,
  appJwt,
  appJwtAuth,
  createGitHubClient,
  GitHubApiError,
  GitHubAuthError,
  installationForRepo,
  postComment,
  type AuthStrategy,
} from '../../src/index.js';
import { captureLogger } from '../helpers/capture-logger.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

// Made for this run; no key is ever committed.
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});
/** As `mishka app create` writes it to `.env`. */
const escapedKey = privateKey.replaceAll('\n', '\\n');

const START = Date.parse('2027-01-15T12:00:00Z');
const MINUTE = 60_000;
const APP = { appId: '12345', privateKey };
const EXCHANGE = 'https://api.github.com/app/installations/7001/access_tokens';
const USER = 'https://api.github.com/user';

function fakeClock() {
  let time = START;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

/** A token exchange answer for `ghs_REDACTED_<name>`, expiring this long after the start. */
function issued(name: string | number, lifetime = 60 * MINUTE): Fixture {
  const fixture = loadFixture('app/installation-token');
  const expires_at = new Date(START + lifetime).toISOString();
  return { ...fixture, body: { token: `ghs_REDACTED_${name}`, expires_at } };
}

function answer(status: number, body: unknown, headers: Record<string, string> = {}): Fixture {
  return { status, body, headers: { 'content-type': 'application/json', ...headers } };
}

async function installationClient(fixtures: (string | Fixture)[], throttle = false) {
  const clock = fakeClock();
  const { fetch, requests } = fakeFetch(...fixtures);
  const { logger, lines } = captureLogger();
  const auth = appInstallationAuth({
    ...APP,
    installationId: 7001,
    fetch,
    logger,
    now: clock.now,
    throttle,
  });
  const client = await createGitHubClient({ auth, fetch, logger, throttle });
  const sent = () => requests.map((r) => [r.url, r.headers['authorization']?.split('.')[0]]);
  return { client, auth, requests, lines, clock, sent };
}

/** The claims of a `Bearer` header, once its signature checks out against the public key. */
function claims(authorization: string | undefined) {
  const [header = '', payload = '', signature = ''] = authorization!
    .replace(/^bearer /i, '')
    .split('.');
  const signed = verify(
    'RSA-SHA256',
    Buffer.from(`${header}.${payload}`),
    publicKey,
    Buffer.from(signature, 'base64url'),
  );
  expect(signed).toBe(true);
  const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as unknown;
  return { header: decode(header), payload: decode(payload) };
}

const failureOf = (request: Promise<unknown>): Promise<Error> =>
  request.then(
    () => expect.fail('expected the request to fail'),
    (error: Error) => error,
  );

describe('App JWT', () => {
  const seconds = START / 1000;

  it.each([
    ['a PEM', privateKey],
    ['a PEM with escaped newlines', escapedKey],
    ['an escaped PEM in double quotes, as `docker run --env-file` passes it', `"${escapedKey}"`],
    ['an escaped PEM in single quotes', `'${escapedKey}'`],
    ['a PEM in quotes with space around them', ` "${privateKey}"\n`],
  ])('signs RS256 with %s, backdated a minute and valid for nine', (_, key) => {
    const jwt = appJwt({ appId: 12345, privateKey: key, now: () => START });

    expect(claims(`Bearer ${jwt}`)).toEqual({
      header: { alg: 'RS256', typ: 'JWT' },
      payload: { iat: seconds - 60, exp: seconds + 540, iss: '12345' },
    });
  });

  const { privateKey: ecKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  it.each([
    ['a truncated key', privateKey.slice(0, 600)],
    ['a key that is not RSA', ecKey],
    ['a key in two pairs of quotes', `""${escapedKey}""`],
    ['a key in quotes that do not match', `"${escapedKey}'`],
  ])('refuses %s without quoting it', (_, key) => {
    let failure: unknown;
    try {
      appJwtAuth({ appId: '12345', privateKey: key });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(GitHubAuthError);
    expect((failure as Error).cause).toBeUndefined();
    expect(inspect(failure)).not.toContain(
      key.replaceAll('\\n', '\n').split('\n')[1]!.slice(0, 20),
    );
  });

  it('does not quote an App ID that is not a number', () => {
    // A mixed-up `.env`: the key where the ID belongs.
    expect(() => appJwt({ appId: escapedKey, privateKey })).toThrow(
      new GitHubAuthError('The App ID must be a number.'),
    );
  });
});

describe('App auth', () => {
  it('Act as the bot', async () => {
    const { fetch, requests } = fakeFetch(
      'app/installation',
      'app/installation-token',
      'app/comment-as-bot',
    );
    const env = { MISHKA_APP_ID: '12345', MISHKA_PRIVATE_KEY: escapedKey };
    const client = await appClientFromEnv(env, {
      repo: 'mishka-demo/demo-meta',
      fetch,
      now: () => START,
      throttle: false,
    });

    const comment = await postComment(client, {
      repo: 'mishka-demo/demo-meta',
      number: 42,
      body: 'Release opened',
    });

    expect(comment.author).toBe('mishka[bot]');
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'GET /repos/mishka-demo/demo-meta/installation',
      'POST /app/installations/7001/access_tokens',
      'POST /repos/mishka-demo/demo-meta/issues/42/comments',
    ]);
    for (const request of requests.slice(0, 2)) {
      expect(request.headers['authorization']).toMatch(/^bearer /);
      expect(claims(request.headers['authorization']).payload).toMatchObject({ iss: '12345' });
    }
    expect(requests[2]!.headers['authorization']).toBe('token ghs_REDACTED_INSTALLATION');
  });

  it('Token renewal', async () => {
    const { client, clock, sent } = await installationClient([
      issued(1, MINUTE),
      issued(2),
      'rest-user',
    ]);
    clock.advance(2 * MINUTE);

    await expect(client.rest.users.getAuthenticated()).resolves.toMatchObject({ status: 200 });

    expect(sent()).toEqual([
      [EXCHANGE, expect.stringMatching(/^bearer /)],
      [EXCHANGE, expect.stringMatching(/^bearer /)],
      [USER, 'token ghs_REDACTED_2'],
    ]);
  });

  it('keeps a token until five minutes before it expires', async () => {
    const { client, clock, requests } = await installationClient([
      issued(1),
      'rest-user',
      issued(2),
      'rest-user',
    ]);

    clock.advance(55 * MINUTE - 1);
    await client.rest.users.getAuthenticated();
    clock.advance(1);
    await client.rest.users.getAuthenticated();

    expect(requests.map((r) => r.url)).toEqual([EXCHANGE, USER, EXCHANGE, USER]);
    expect(requests[3]!.headers['authorization']).toBe('token ghs_REDACTED_2');
  });

  it('shares one fetch between concurrent callers', async () => {
    const { fetch, requests } = fakeFetch(issued(1));
    const auth = appInstallationAuth({
      ...APP,
      installationId: 7001,
      fetch,
      now: () => START,
      throttle: false,
    });

    await expect(Promise.all([auth.token(), auth.token(), auth.token()])).resolves.toEqual(
      Array(3).fill('ghs_REDACTED_1'),
    );
    expect(requests).toHaveLength(1);
  });

  it('asks again after a failed exchange', async () => {
    const { fetch } = fakeFetch(answer(500, { message: 'Server Error' }), issued(1));
    const auth = appInstallationAuth({
      ...APP,
      installationId: 7001,
      fetch,
      now: () => START,
      throttle: false,
    });

    await expect(auth.token()).rejects.toThrow('HTTP 500');
    await expect(auth.token()).resolves.toBe('ghs_REDACTED_1');
  });

  it('Revoked token', async () => {
    const { client, sent } = await installationClient([
      issued(1),
      'bad-credentials',
      issued(2),
      'rest-user',
    ]);

    await expect(client.rest.users.getAuthenticated()).resolves.toMatchObject({ status: 200 });

    expect(sent()).toEqual([
      [EXCHANGE, expect.stringMatching(/^bearer /)],
      [USER, 'token ghs_REDACTED_1'],
      [EXCHANGE, expect.stringMatching(/^bearer /)],
      [USER, 'token ghs_REDACTED_2'],
    ]);
    expect(client.calls).toEqual({ rest: 2, graphql: 0 });
  });

  it('retries a revoked token once, not twice', async () => {
    const { client, requests } = await installationClient([
      issued(1),
      'bad-credentials',
      issued(2),
      'bad-credentials',
    ]);

    const error = await failureOf(client.rest.users.getAuthenticated());

    expect(error).toMatchObject({ status: 401 });
    expect(requests).toHaveLength(4);
  });

  it('sends a write again, unchanged, after a revoked token', async () => {
    const bodies: unknown[] = [];
    const { fetch } = fakeFetch(issued(1), 'bad-credentials', issued(2), 'app/comment-as-bot');
    const recording: typeof fetch = (input, init) => {
      if (String(input).endsWith('/comments')) bodies.push(init?.body);
      return fetch(input, init);
    };
    const auth = appInstallationAuth({
      ...APP,
      installationId: 7001,
      fetch: recording,
      now: () => START,
      throttle: false,
    });
    const client = await createGitHubClient({ auth, fetch: recording, throttle: false });

    await postComment(client, { repo: 'o/r', number: 1, body: 'once' });

    expect(bodies).toEqual(['{"body":"once"}', '{"body":"once"}']);
  });

  it('retries a revoked token on GraphQL too', async () => {
    const { client } = await installationClient([
      issued(1),
      'bad-credentials',
      issued(2),
      'graphql-viewer',
    ]);

    await expect(client.graphql('query { viewer { login } }')).resolves.toBeDefined();
    expect(client.calls).toEqual({ rest: 0, graphql: 2 });
  });

  it('fetches one replacement for requests rejected together', async () => {
    let exchanges = 0;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const authorization = (init?.headers as Record<string, string>)['authorization'];
      const fixture =
        String(input) === EXCHANGE
          ? issued(++exchanges)
          : loadFixture(authorization === 'token ghs_REDACTED_1' ? 'bad-credentials' : 'rest-user');
      // The second rejection arrives after the replacement has been issued.
      if (String(input).endsWith('?n=2') && authorization === 'token ghs_REDACTED_1') {
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      return new Response(JSON.stringify(fixture.body), fixture);
    };
    const auth = appInstallationAuth({
      ...APP,
      installationId: 7001,
      fetch,
      now: () => START,
      throttle: false,
    });
    const client = await createGitHubClient({ auth, fetch, throttle: false });

    await Promise.all(
      [1, 2].map((n) => client.rest.users.getAuthenticated({ n } as Record<string, unknown>)),
    );

    expect(exchanges).toBe(2);
  });

  it('does not retry a 401 for a strategy that cannot renew', async () => {
    const { fetch, requests } = fakeFetch('bad-credentials');
    const auth: AuthStrategy = { token: async () => 'ghs_REDACTED_OWN' };
    const client = await createGitHubClient({ auth, fetch, throttle: false });

    await expect(client.rest.users.getAuthenticated()).rejects.toMatchObject({ status: 401 });
    expect(requests).toHaveLength(1);
  });

  it('renews during a throttled write without waiting on itself', async () => {
    const { client, clock, requests } = await installationClient(
      [issued(1), 'app/comment-as-bot', issued(2), 'app/comment-as-bot'],
      true,
    );
    await postComment(client, { repo: 'o/r', number: 1, body: 'first' });
    clock.advance(58 * MINUTE);

    await postComment(client, { repo: 'o/r', number: 1, body: 'second' });

    expect(requests[3]!.headers['authorization']).toBe('token ghs_REDACTED_2');
  }, 20_000);

  it.each([
    [401, "check the server clock and the App's private key"],
    [404, 'is the App still installed?'],
  ])('reports a %i from the token exchange without retrying it', async (status, hint) => {
    const said = 'A JSON web token could not be decoded';
    const { fetch, requests } = fakeFetch(answer(status, { message: said }));
    const auth = appInstallationAuth({ ...APP, installationId: 7001, fetch, throttle: false });

    const error = await failureOf(createGitHubClient({ auth, fetch, throttle: false }));

    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({
      status,
      message:
        `GitHub did not issue an installation token for App 12345, installation 7001 ` +
        `(HTTP ${status}): ${said} (${hint})`,
    });
    expect(requests).toHaveLength(1);
  });

  it('passes a rate limit on the token exchange through a throttled request', async () => {
    const limited = answer(
      403,
      { message: 'API rate limit exceeded' },
      { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '2000000000' },
    );
    const { client, clock } = await installationClient([issued(1), 'rest-user', limited], true);
    await client.rest.users.getAuthenticated();
    clock.advance(60 * MINUTE);

    const error = await failureOf(client.rest.users.getAuthenticated());

    expect(error).toMatchObject({ status: 403, rateLimit: { kind: 'primary' } });
    expect(error.message).toContain('GitHub rate limit exceeded; resets at 2033-');
  });

  it('rejects an exchange answer without a usable token, without quoting it', async () => {
    const { fetch } = fakeFetch(answer(201, { token: 'ghs_REDACTED_1', expires_at: 'soon' }));
    const auth = appInstallationAuth({ ...APP, installationId: 7001, fetch, throttle: false });

    const error = await failureOf(auth.token());

    expect(error.message).toBe(
      "GitHub's answer has no usable installation token for App 12345, installation 7001.",
    );
    expect(inspect(error)).not.toContain('ghs_REDACTED_1');
  });
});

describe('App helpers', () => {
  async function jwtClient(...fixtures: (string | Fixture)[]) {
    const { fetch } = fakeFetch(...fixtures);
    return createGitHubClient({ auth: appJwtAuth(APP), fetch, throttle: false });
  }

  it("finds a repo's installation", async () => {
    const client = await jwtClient('app/installation');

    await expect(installationForRepo(client, 'mishka-demo/demo-meta')).resolves.toBe(7001);
  });

  it("reads the bot login from the App's slug", async () => {
    await expect(appBotLogin(await jwtClient('app/app'))).resolves.toBe('mishka[bot]');
  });

  it('names the settings that are missing from the environment', async () => {
    await expect(appClientFromEnv({}, { repo: 'o/r' })).rejects.toThrow(
      new GitHubAuthError('App mode needs MISHKA_APP_ID and MISHKA_PRIVATE_KEY.'),
    );
  });

  it('says when the App is not installed on the repo', async () => {
    const { fetch } = fakeFetch(answer(404, { message: 'Not Found' }));
    const env = { MISHKA_APP_ID: '12345', MISHKA_PRIVATE_KEY: privateKey };

    await expect(appClientFromEnv(env, { repo: 'o/r', fetch, throttle: false })).rejects.toThrow(
      'Found no installation of App 12345 for o/r (HTTP 404): Not Found ' +
        '(is the App installed on the repository?)',
    );
  });
});

describe('App errors', () => {
  const env = { MISHKA_APP_ID: '12345', MISHKA_PRIVATE_KEY: privateKey };
  const LOOKUP = 'Found no installation of App 12345 for o/r';
  const TOKEN_EXCHANGE =
    'GitHub did not issue an installation token for App 12345, installation 7001';
  /** A token no client here has seen, so only its shape gives it away. */
  const UNSEEN = 'ghs_REDACTED_UNSEEN';

  /** Fails the installation lookup, or lets it through and fails the token exchange. */
  async function appFailure(at: string, fail: (authorization: string) => Response) {
    const { logger, lines } = captureLogger();
    const jwts: string[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const authorization = (init?.headers as Record<string, string>)['authorization']!;
      jwts.push(authorization.split(' ')[1]!);
      if (at === TOKEN_EXCHANGE && String(input).endsWith('/installation')) {
        const found = loadFixture('app/installation');
        return new Response(JSON.stringify(found.body), found);
      }
      return fail(authorization);
    };
    const error = await failureOf(
      appClientFromEnv(env, { repo: 'o/r', fetch, logger, throttle: false }),
    );
    return { error, jwts, captured: inspect([error, ...lines], { depth: 8 }) };
  }

  const refuse = (message: string) => () =>
    new Response(JSON.stringify({ message }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });

  /** As Node's `fetch` fails: the reason is on the cause. */
  const drop = (cause: Error) => (): never => {
    throw new TypeError('fetch failed', { cause });
  };

  it.each([LOOKUP, TOKEN_EXCHANGE])("keeps GitHub's status and message: %s", async (at) => {
    const { error } = await appFailure(at, refuse("'Expiration time' claim is too far ahead"));

    expect(error).toMatchObject({ status: 401, network: false });
    expect(error.message).toBe(
      `${at} (HTTP 401): 'Expiration time' claim is too far ahead ` +
        "(check the server clock and the App's private key)",
    );
  });

  it.each([LOOKUP, TOKEN_EXCHANGE])('shows the network error, not a 500: %s', async (at) => {
    const reason = 'getaddrinfo ENOTFOUND api.github.com';

    const { error } = await appFailure(at, drop(new Error(reason)));

    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ status: undefined, network: true });
    expect(error.message).toBe(`${at}: ${reason}`);
    expect(error.cause).toBeUndefined();
  });

  it('shows the error code when a network error has no message', async () => {
    const refused = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });

    const { error } = await appFailure(LOOKUP, drop(refused));

    expect(error.message).toBe(`${LOOKUP}: ECONNREFUSED`);
  });

  const leaky = (authorization: string) =>
    `saw ${authorization}, ${UNSEEN} and ${escapedKey.slice(0, -2)} here`;

  it.each([
    ["GitHub's message", (authorization: string) => refuse(leaky(authorization))()],
    ['a network error', (authorization: string) => drop(new Error(leaky(authorization)))()],
  ])('redacts the key, JWT and tokens in %s', async (_, fail) => {
    for (const at of [LOOKUP, TOKEN_EXCHANGE]) {
      const { error, jwts, captured } = await appFailure(at, fail);

      expect(error.message).toContain('saw bearer [REDACTED], [REDACTED] and [REDACTED] here');
      expect(error.cause).toBeUndefined();
      const keyLines = privateKey.split('\n').filter((line) => line.length === 64);
      for (const secret of [...jwts, ...keyLines, UNSEEN]) expect(captured).not.toContain(secret);
    }
  });
});

describe('App secrecy', () => {
  it('keeps the key, the JWTs and every installation token out of errors and logs', async () => {
    // The key is never sent, so no server can echo it; its lines must still appear nowhere.
    const keyLines = privateKey.split('\n').filter((line) => line.length === 64);
    const sent = new Set<string>();
    const { logger, lines } = captureLogger();
    let exchanges = 0;
    let failExchange = false;
    // A hostile server that quotes back the credentials it has seen, rotated ones included.
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const authorization = (init?.headers as Record<string, string>)['authorization']!;
      const [scheme, credential] = authorization.split(' ') as [string, string];
      sent.add(credential);
      const url = new URL(String(input));
      // A request signed with a JWT can only be told about JWTs; one with a token, about both.
      const known = [...sent].filter((value) => scheme === 'token' || value.startsWith('eyJ'));
      const echo = { message: `rejected ${known.join(' ')}` };
      let fixture = answer(401, echo);
      if (url.pathname === '/repos/o/r/installation') {
        fixture = loadFixture('app/installation');
      }
      if (url.pathname.endsWith('/access_tokens') && !failExchange) {
        fixture = issued(++exchanges);
      }
      return new Response(JSON.stringify(fixture.body), fixture);
    };
    const options = { fetch, logger, now: () => START, throttle: false };
    const env = { MISHKA_APP_ID: '12345', MISHKA_PRIVATE_KEY: escapedKey };
    const client = await appClientFromEnv(env, { repo: 'o/r', ...options });
    const asApp = await createGitHubClient({ auth: appJwtAuth(APP), ...options });

    const errors = [
      // Rejected with one token, renewed, and rejected again: both are echoed.
      await failureOf(client.rest.users.getAuthenticated()),
      await failureOf(client.graphql('query { viewer { login } }')),
      await failureOf(appBotLogin(asApp)),
      await failureOf(installationForRepo(asApp, 'o/other')),
    ];
    failExchange = true;
    errors.push(
      await failureOf(client.rest.users.getAuthenticated()),
      await failureOf(appClientFromEnv(env, { repo: 'o/r', ...options })),
    );
    client.reportCallBudget();

    expect(exchanges).toBeGreaterThan(2);
    expect(errors[0]!.message).toContain('[REDACTED]');
    expect(errors[2]!.message).toContain('[REDACTED]');
    const captured = [...lines, ...errors, client, asApp]
      .map((value) => inspect(value, { depth: 8 }))
      .join('\n');
    expect(keyLines.length).toBeGreaterThan(10);
    for (const secret of [...sent, ...keyLines]) expect(captured).not.toContain(secret);
    for (const error of errors) expect(error.cause).toBeUndefined();
  });
});
