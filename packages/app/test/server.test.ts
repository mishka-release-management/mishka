import type { Server } from 'node:http';
import { connect } from 'node:net';
import { bindSignal, createGitHubClient } from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandlerRegistry, type Handler, type HandlerContext } from '../src/registry.js';
import { createServer, MAX_BODY_BYTES, type ServerOptions } from '../src/server.js';
import {
  captureLogger,
  CLIENT,
  deferred,
  issueEvent,
  issueKeys,
  openPost,
  SECRET,
  settle,
  sign,
  startServer,
  stopServer,
} from './helpers.js';

const MEBIBYTE = 1024 * 1024;
const servers: Server[] = [];

async function start(handle?: Handler['handle'], options?: Partial<ServerOptions>) {
  const started = await startServer(handle, options);
  servers.push(started.server);
  return started;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(stopServer));
});

/** A handler that records its runs. */
function recorder() {
  const runs: HandlerContext[] = [];
  return { runs, handle: async (context: HandlerContext) => void runs.push(context) };
}

describe('webhook intake', () => {
  it('Unsigned payload', async () => {
    const { runs, handle } = recorder();
    const clientFor = vi.fn(async () => CLIENT);
    const { deliver, lines } = await start(handle, { clientFor });
    const signature = sign(JSON.stringify(issueEvent(42)), 'other-fake-secret');

    for (const bad of [null, '', 'sha256=abc', signature]) {
      expect(await deliver({ signature: bad })).toEqual({ status: 401, text: '' });
    }
    await settle();
    expect(runs).toEqual([]);
    expect(clientFor).not.toHaveBeenCalled();
    expect(lines.join('\n')).not.toMatch(/sha256|payload-marker|fake-webhook-secret/);

    // The rejected requests did not use up the delivery ID.
    expect((await deliver()).status).toBe(202);
  });

  it('Unsigned payload: a request with no signature is answered before its body', async () => {
    const { port } = await start();
    const { post, status } = openPost(port, { 'content-length': 1000 });
    expect(await status).toBe(401);
    post.destroy();
  });

  it('Duplicate delivery', async () => {
    const { runs, handle } = recorder();
    const { deliver } = await start(handle);

    expect(await deliver({ id: 'abc' })).toEqual({ status: 202, text: '' });
    expect(await deliver({ id: 'abc' })).toEqual({ status: 200, text: '{"duplicate":true}' });
    await settle();
    expect(runs).toHaveLength(1);
  });

  it('Duplicate delivery: a redelivery while the first is still running', async () => {
    const gate = deferred();
    const handle = vi.fn(() => gate.promise);
    const { deliver } = await start(handle);
    await deliver();
    expect((await deliver()).status).toBe(200);
    gate.resolve();
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('Events for one release arrive together', async () => {
    const gate = deferred();
    const log: string[] = [];
    const { deliver } = await start(async ({ deliveryId }) => {
      log.push(`start ${deliveryId}`);
      await gate.promise;
      log.push(`end ${deliveryId}`);
    });
    // Both are acknowledged while the first handler is still running.
    expect((await deliver({ id: 'one' })).status).toBe(202);
    expect((await deliver({ id: 'two' })).status).toBe(202);
    expect(log).toEqual(['start one']);
    gate.resolve();
    await vi.waitFor(() => expect(log).toEqual(['start one', 'end one', 'start two', 'end two']));
  });

  it('Events for different releases', async () => {
    const gate = deferred();
    const started: string[] = [];
    const { deliver } = await start(async ({ key }) => {
      started.push(key);
      await gate.promise;
    });
    await deliver({ id: 'one', payload: issueEvent(42) });
    await deliver({ id: 'two', payload: issueEvent(57) });
    expect(started).toEqual(['acme/meta#42', 'acme/meta#57']);
    gate.resolve();
  });

  it('Oversized body: by its declared length, before the signature is checked', async () => {
    const { runs, handle } = recorder();
    const { port } = await start(handle);
    const { post, status } = openPost(port, { 'content-length': MAX_BODY_BYTES + 1 });
    expect(await status).toBe(413);
    expect(runs).toEqual([]);
    post.destroy();
  });

  it('Oversized body: sent in chunks with no declared length', async () => {
    const { runs, handle } = recorder();
    const { port } = await start(handle);
    const { post, status } = openPost(port, { 'x-hub-signature-256': sign('unrelated') });
    post.write(Buffer.alloc(MAX_BODY_BYTES));
    post.end('x');
    expect(await status).toBe(413);
    expect(runs).toEqual([]);
  });

  it('accepts a body of exactly 25 MB', async () => {
    const { deliver } = await start();
    const payload = JSON.stringify(issueEvent(42));
    const body = payload + ' '.repeat(MAX_BODY_BYTES - payload.length);
    expect((await deliver({ body })).status).toBe(202);
  });

  it('answers 400 to a signed request it cannot use', async () => {
    const { runs, handle } = recorder();
    const { deliver } = await start(handle);
    for (const bad of [
      { body: '{' },
      { body: 'null' },
      { body: '[]' },
      { id: null },
      { id: 'a b' },
      { id: 'x'.repeat(101) },
      { event: null },
      { event: 'Issues!' },
    ]) {
      expect(await deliver(bad)).toEqual({ status: 400, text: '' });
    }
    await settle();
    expect(runs).toEqual([]);
  });

  it('serves healthz, and answers 404 and 405 to everything else', async () => {
    const { url } = await start();
    const health = await fetch(`${url}/healthz`);
    expect([health.status, await health.json()]).toEqual([200, { ok: true }]);
    expect((await fetch(`${url}/`)).status).toBe(404);
    expect((await fetch(`${url}/webhooks/`, { method: 'POST' })).status).toBe(404);
    const get = await fetch(`${url}/webhooks`);
    expect([get.status, get.headers.get('allow')]).toEqual([405, 'POST']);
    const post = await fetch(`${url}/healthz`, { method: 'POST' });
    expect([post.status, post.headers.get('allow')]).toEqual([405, 'GET']);
  });

  it('refuses to start with an empty secret', () => {
    const { logger } = captureLogger();
    const handlers = new HandlerRegistry();
    expect(() =>
      createServer({ secret: '', handlers, logger, clientFor: async () => CLIENT }),
    ).toThrow('empty');
  });
});

describe('handlers', () => {
  it('receive the payload, the delivery ID and the client of the installation', async () => {
    const { runs, handle } = recorder();
    const clientFor = vi.fn(async () => CLIENT);
    const { deliver } = await start(handle, { clientFor });
    await deliver();
    await settle();
    expect(clientFor).toHaveBeenCalledWith(7001);
    expect(runs).toEqual([
      {
        eventName: 'issues',
        payload: issueEvent(42),
        deliveryId: 'abc',
        key: 'acme/meta#42',
        client: CLIENT,
        signal: expect.any(AbortSignal) as AbortSignal,
      },
    ]);
  });

  it('match the event and the action, and run once for each release', async () => {
    const seen: string[] = [];
    const handler = (name: string, keys: string[]): Handler => ({
      keyOf: async () => keys,
      handle: async ({ key }) => void seen.push(`${name} ${key}`),
    });
    const handlers = new HandlerRegistry()
      .on('push', '*', handler('push', ['a#1', 'b#2', 'a#1']))
      .on('issues', 'edited', handler('edited', ['a#1']))
      .on('issues', 'closed', handler('closed', ['a#1']))
      .on('issues', '*', handler('any', ['a#1']))
      .on('issues', '*', handler('none', []));
    const { deliver } = await start(undefined, { handlers });

    await deliver({ id: 'one', event: 'push', payload: { installation: { id: 1 } } });
    await settle();
    expect(seen.splice(0)).toEqual(['push a#1', 'push b#2']);

    await deliver({ id: 'two' });
    await settle();
    expect(seen).toEqual(['edited a#1', 'any a#1']);
  });

  it('are not run for an event with no handler or no installation', async () => {
    const { runs, handle } = recorder();
    const { deliver, lines } = await start(handle);
    expect((await deliver({ id: 'one', event: 'ping' })).status).toBe(202);
    expect((await deliver({ id: 'two', payload: { action: 'edited' } })).status).toBe(202);
    await settle();
    expect(runs).toEqual([]);
    expect(lines).toEqual([
      'debug: Delivery one (ping): no handler',
      'warn: Delivery two (issues): ignored, as it names no installation',
    ]);
  });

  it('log their errors with the delivery ID and no secret, and the server carries on', async () => {
    const jwt = 'eyJhbGciOi.eyJpc3Mi.c2lnbmF0dXJl';
    const clientFor = vi
      .fn(async () => CLIENT)
      .mockRejectedValueOnce(new Error(`no client\nfor ghs_REDACTED_token ${jwt} ${SECRET}`));
    const handle = vi.fn(async () => {
      throw new Error('handler broke', { cause: new Error('cause-marker') });
    });
    const handlers = new HandlerRegistry().on('issues', '*', { keyOf: issueKeys, handle });
    const { deliver, lines } = await start(undefined, { handlers, clientFor });

    await deliver({ id: 'one' });
    await deliver({ id: 'two' });
    await settle();

    expect(lines).toEqual([
      'error: Delivery one (issues): finding the releases failed: ' +
        'Error: no client for [REDACTED] [REDACTED] [REDACTED]',
      'error: Delivery two (issues): the handler for acme/meta#42 failed: Error: handler broke',
    ]);
  });
});

describe('keyOf', () => {
  /** A `push` handler that records its runs. */
  function pushHandlers(keyOf: Handler['keyOf']) {
    const { runs, handle } = recorder();
    const handlers = new HandlerRegistry().on('push', '*', { keyOf, handle });
    return { runs, handlers, handle };
  }
  const push = (id: string) => ({ id, event: 'push', payload: { installation: { id: 7001 } } });

  it('is given the event, the payload, the client and a signal', async () => {
    const keyOf = vi.fn<Handler['keyOf']>(async () => []);
    const { handlers } = pushHandlers(keyOf);
    const { deliver } = await start(undefined, { handlers });
    await deliver(push('one'));
    await settle();
    expect(keyOf.mock.calls).toEqual([
      ['push', { installation: { id: 7001 } }, CLIENT, expect.any(AbortSignal)],
    ]);
  });

  it('runs the handler once for each distinct key', async () => {
    const { runs, handlers } = pushHandlers(async () => ['a#1', 'b#2', 'a#1']);
    const { deliver } = await start(undefined, { handlers });
    await deliver(push('one'));
    await settle();
    expect(runs.map((run) => run.key)).toEqual(['a#1', 'b#2']);
  });

  it('drops an acknowledged event when it returns no key', async () => {
    const { runs, handlers } = pushHandlers(async () => []);
    const { deliver, lines } = await start(undefined, { handlers });
    expect((await deliver(push('one'))).status).toBe(202);
    await settle();
    expect(runs).toEqual([]);
    expect(lines).toEqual(['debug: Delivery one (push): concerns no release']);
  });

  it('runs nothing when it throws, and logs it with the delivery ID', async () => {
    const { runs, handlers, handle } = pushHandlers(async () => {
      throw new TypeError('no repository');
    });
    // Another handler of the same event is not affected.
    handlers.on('push', '*', { keyOf: async () => ['b#2'], handle });
    const { deliver, lines } = await start(undefined, { handlers });
    expect((await deliver(push('one'))).status).toBe(202);
    await settle();
    expect(runs.map((run) => run.key)).toEqual(['b#2']);
    expect(lines).toEqual([
      'error: Delivery one (push): finding the releases failed: TypeError: no repository',
    ]);
  });

  it('runs nothing when it returns something other than an array', async () => {
    const { runs, handlers } = pushHandlers((async () => 'a#1') as unknown as Handler['keyOf']);
    const { deliver, lines } = await start(undefined, { handlers });
    await deliver(push('one'));
    await settle();
    expect(runs).toEqual([]);
    expect(lines).toEqual([expect.stringContaining('did not return an array')]);
  });

  it('queues events whose releases resolve together in arrival order', async () => {
    const lookup = deferred();
    const { runs, handlers } = pushHandlers(async () => {
      await lookup.promise;
      return ['a#1'];
    });
    handlers.on('issues', '*', {
      keyOf: async () => {
        await lookup.promise;
        return ['a#1'];
      },
      handle: async (context) => void runs.push(context),
    });
    const { deliver } = await start(undefined, { handlers });

    expect((await deliver({ id: 'first' })).status).toBe(202);
    expect((await deliver(push('second'))).status).toBe(202);
    await settle();
    expect(runs).toEqual([]);

    lookup.resolve();
    await vi.waitFor(() => expect(runs.map((run) => run.deliveryId)).toEqual(['first', 'second']));
  });

  it('is given up after its deadline, and holds back no later event', async () => {
    let aborted: AbortSignal | undefined;
    const { runs, handlers } = pushHandlers(async () => ['a#1']);
    handlers.on('issues', '*', {
      keyOf: (_eventName, _payload, _client, signal) => {
        aborted = signal;
        return new Promise(() => {});
      },
      handle: async (context) => void runs.push(context),
    });
    const { deliver, lines } = await start(undefined, { handlers, keyOfTimeoutMs: 100 });

    await deliver({ id: 'stuck' });
    await deliver(push('next'));
    await vi.waitFor(() => expect(runs.map((run) => run.deliveryId)).toEqual(['next']));
    await vi.waitFor(() => expect(aborted?.aborted).toBe(true));
    expect(lines).toEqual([
      'error: Delivery stuck (issues): finding the releases failed: ' +
        'TimeoutError: timed out after 100 ms',
    ]);
  });

  it('Slow key lookup does not block others', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      const { runs, handlers } = pushHandlers(
        () => new Promise((resolve) => setTimeout(() => resolve(['acme/meta#42']), 20_000)),
      );
      handlers.on('issues', '*', {
        keyOf: issueKeys,
        handle: async (context) => void runs.push(context),
      });
      const { deliver } = await start(undefined, { handlers });

      await deliver(push('slow-push'));
      await deliver({ id: 'fast', payload: issueEvent(57) });
      await vi.waitFor(() => expect(runs.map((run) => run.key)).toEqual(['acme/meta#57']));

      await vi.advanceTimersByTimeAsync(20_000);
      await vi.waitFor(() =>
        expect(runs.map((run) => run.key)).toEqual(['acme/meta#57', 'acme/meta#42']),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('handler timeout', () => {
  it('a handler that never settles does not block the next task for its release', async () => {
    const signals = new Map<string, AbortSignal>();
    const { deliver, lines } = await start(
      ({ deliveryId, signal }) => {
        signals.set(deliveryId, signal);
        return deliveryId === 'stuck' ? new Promise(() => {}) : Promise.resolve();
      },
      { handlerTimeoutMs: 100 },
    );
    await deliver({ id: 'stuck' });
    await deliver({ id: 'next' });
    expect([...signals.keys()]).toEqual(['stuck']);

    await vi.waitFor(() => expect([...signals.keys()]).toEqual(['stuck', 'next']));
    expect(signals.get('stuck')?.aborted).toBe(true);
    expect(signals.get('next')?.aborted).toBe(false);
    expect(lines).toEqual([
      'error: Delivery stuck (issues): the handler for acme/meta#42 failed: ' +
        'TimeoutError: timed out after 100 ms',
    ]);
  });

  it('Timed-out handler stops writing', async () => {
    const methods: string[] = [];
    const client = await createGitHubClient({
      auth: { token: async () => 'ghs_REDACTED_TEST' },
      throttle: false,
      fetch: async (_url, init) => {
        methods.push(init?.method ?? 'GET');
        return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const write = (signal: AbortSignal) =>
      bindSignal(client, signal).rest.issues.createComment({
        owner: 'acme',
        repo: 'meta',
        issue_number: 42,
        body: 'hello',
      });
    const outcomes: Record<string, unknown> = {};
    const release = deferred();
    const { deliver } = await start(
      async ({ deliveryId, signal }) => {
        if (deliveryId === 'next') {
          outcomes['next-started'] = true;
          return;
        }
        // Writes while it is within its time, and again after the next task has started.
        await write(signal);
        await release.promise;
        outcomes['late'] = await write(signal).catch((error: unknown) => error);
      },
      { handlerTimeoutMs: 100 },
    );
    await deliver({ id: 'stuck' });
    await deliver({ id: 'next' });
    await vi.waitFor(() => expect(outcomes['next-started']).toBe(true));

    release.resolve();
    await vi.waitFor(() => expect(outcomes['late']).toBeInstanceOf(Error));
    expect((outcomes['late'] as Error).name).toBe('AbortError');
    // Only the write made in time reached GitHub.
    expect(methods).toEqual(['POST']);
  });

  it('refuses a timeout that a timer cannot keep', () => {
    const { logger } = captureLogger();
    const handlers = new HandlerRegistry();
    const base = { secret: SECRET, handlers, logger, clientFor: async () => CLIENT };
    for (const ms of [0, -1, NaN, Infinity, 2 ** 31]) {
      expect(() => createServer({ ...base, handlerTimeoutMs: ms })).toThrow('timeout');
      expect(() => createServer({ ...base, keyOfTimeoutMs: ms })).toThrow('timeout');
    }
  });
});

describe('limits on unverified requests', () => {
  const unverified = (length: number) => ({
    'content-length': length,
    'x-hub-signature-256': sign('unrelated'),
  });

  it('bounds what large bodies may hold between them, and still takes small ones', async () => {
    const { server, port, deliver } = await start(undefined, { sharedBodyBytes: 2 * MEBIBYTE });
    let received = () => 0;
    server.once('connection', (socket) => (received = () => socket.bytesRead));
    // Holds all of the shared budget, without finishing.
    const slow = openPost(port, unverified(10 * MEBIBYTE));
    slow.post.write(Buffer.alloc(3 * MEBIBYTE));
    await vi.waitFor(() => expect(received()).toBeGreaterThan(3 * MEBIBYTE));

    // Just over what is free to every body, so it is all sent by the time it is turned away.
    const large = JSON.stringify({ pad: 'x'.repeat(MEBIBYTE) });
    let id = 0;
    const next = () => deliver({ id: `large-${(id += 1)}`, event: 'ping', body: large });
    await vi.waitFor(async () => expect((await next()).status).toBe(503));
    expect((await deliver({ id: 'small' })).status).toBe(202);

    // What an abandoned body held is given back.
    slow.post.destroy();
    await vi.waitFor(async () => expect((await next()).status).toBe(202));
  });

  it('drops a request that is too slow to finish', async () => {
    const { runs, handle } = recorder();
    const { server, port, lines } = await start(handle);
    // Node applies the smaller of the two to the headers, so both are lowered.
    server.headersTimeout = 200;
    server.requestTimeout = 200;
    const { post, status } = openPost(port, unverified(100));
    post.write('{');
    expect([408, 'closed']).toContain(await status);
    await settle();
    expect(runs).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('closes the connection after rejecting, so the rest of the body is not read', async () => {
    const { port } = await start();
    const socket = connect(port, '127.0.0.1');
    let answer = '';
    socket.on('data', (data) => (answer += data.toString()));
    socket.on('error', () => {});
    socket.write('POST /webhooks HTTP/1.1\r\nHost: x\r\nContent-Length: 1000000\r\n\r\n');
    await new Promise((done) => socket.on('close', done));
    expect(answer).toMatch(/^HTTP\/1\.1 401 [\s\S]*connection: close/i);
  });

  it('sets timeouts and a connection limit', async () => {
    const { server } = await start();
    expect(server.headersTimeout).toBe(10_000);
    expect(server.requestTimeout).toBe(30_000);
    expect(server.maxConnections).toBe(128);
  });
});
