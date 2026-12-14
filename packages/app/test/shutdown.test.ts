/**
 * The clean stop (#60): a real server on localhost, with signals from a fake emitter and a fake
 * `exit`, so that the test process is neither signalled nor ended.
 */
import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReleaseQueue } from '../src/queue.js';
import { HandlerRegistry, type Handler } from '../src/registry.js';
import { installShutdown } from '../src/shutdown.js';
import {
  CLIENT,
  captureLogger,
  deferred,
  issueEvent,
  issueKeys,
  openPost,
  settle,
  sign,
  startServer,
} from './helpers.js';

const KEY = 'acme/meta#42';
const servers: Server[] = [];
const uninstall: (() => void)[] = [];

afterEach(() => {
  uninstall.splice(0).forEach((off) => off());
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

interface Setup {
  handle?: Handler['handle'];
  keyOf?: Handler['keyOf'];
  seconds?: number;
}

async function start({ handle = async () => {}, keyOf = issueKeys, seconds = 25 }: Setup = {}) {
  const queue = new ReleaseQueue();
  const handlers = new HandlerRegistry().on('issues', '*', { keyOf, handle });
  const started = await startServer(undefined, { queue, handlers, clientFor: async () => CLIENT });
  servers.push(started.server);
  const signals = new EventEmitter();
  const { logger, lines } = captureLogger();
  const exit = vi.fn<(code: number) => void>();
  const stopReconcile = vi.fn();
  uninstall.push(
    installShutdown({
      server: started.server,
      stopReconcile,
      queue,
      seconds,
      logger,
      signals,
      exit,
    }),
  );
  return { ...started, queue, signals, exit, stopReconcile, logged: lines };
}

const health = async (url: string) => {
  const response = await fetch(`${url}/healthz`);
  return { status: response.status, retryAfter: response.headers.get('retry-after') };
};

describe('Graceful shutdown', () => {
  it.each(['SIGTERM', 'SIGINT'])(
    'Graceful shutdown: on %s new deliveries get 503, the handler finishes, and it exits 0',
    async (signal) => {
      const gate = deferred();
      let finished = false;
      const handle = vi.fn(async () => {
        await gate.promise;
        finished = true;
      });
      const app = await start({ handle });
      expect((await app.deliver({ id: 'one' })).status).toBe(202);
      await vi.waitFor(() => expect(handle).toHaveBeenCalled());

      app.signals.emit(signal);

      // On a new connection too: the server keeps listening until the work is done.
      expect((await app.deliver({ id: 'two', payload: issueEvent(57) })).status).toBe(503);
      expect(await health(app.url)).toEqual({ status: 503, retryAfter: '10' });
      expect(app.stopReconcile).toHaveBeenCalledTimes(1);
      expect(app.exit).not.toHaveBeenCalled();

      gate.resolve();

      await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
      expect(finished).toBe(true);
      expect(handle).toHaveBeenCalledTimes(1);
      expect(app.server.listening).toBe(false);
    },
  );

  it('waits for an accepted delivery whose releases are still being looked up', async () => {
    const lookup = deferred();
    const handle = vi.fn(async () => {});
    const app = await start({
      handle,
      keyOf: async (...args) => {
        await lookup.promise;
        return issueKeys(...args);
      },
    });
    expect((await app.deliver()).status).toBe(202);
    expect(app.queue.size).toBe(0);

    app.signals.emit('SIGTERM');
    await settle();
    expect(app.exit).not.toHaveBeenCalled();

    lookup.resolve();

    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('accepts and finishes a delivery that was arriving when the signal came', async () => {
    const handle = vi.fn(async () => {});
    const app = await start({ handle });
    const body = JSON.stringify(issueEvent(42));
    const { post, status } = openPost(app.port, {
      'content-length': Buffer.byteLength(body),
      'x-hub-signature-256': sign(body),
      'x-github-delivery': 'slow',
      'x-github-event': 'issues',
    });
    post.write(body.slice(0, 10));
    await new Promise((done) => setTimeout(done, 50));

    app.signals.emit('SIGTERM');
    await settle();
    expect(app.exit).not.toHaveBeenCalled();
    post.end(body.slice(10));

    expect(await status).toBe(202);
    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
    expect(handle).toHaveBeenCalledTimes(1);
  });

  it('exits 1 at the deadline, naming what is still running', async () => {
    const app = await start({ handle: () => new Promise<never>(() => {}), seconds: 1 });
    await app.deliver();

    app.signals.emit('SIGTERM');

    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(1), { timeout: 5_000 });
    expect(app.logged).toContain(
      `warn: Shutdown: gave up after 1s with work still running: ${KEY}`,
    );
    expect(app.exit).toHaveBeenCalledTimes(1);
  });

  it('exits 1 at the deadline, naming a delivery that was not yet queued', async () => {
    const app = await start({ keyOf: () => new Promise<never>(() => {}), seconds: 1 });
    await app.deliver({ id: 'stuck' });

    app.signals.emit('SIGTERM');

    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(1), { timeout: 5_000 });
    expect(app.logged).toContain(
      'warn: Shutdown: gave up after 1s with work still running: delivery stuck',
    );
  });

  it('exits 0 at the deadline when only a request that was never accepted is left', async () => {
    const app = await start({ seconds: 1 });
    const { post } = openPost(app.port, {
      'content-length': 100,
      'x-hub-signature-256': sign('never sent'),
    });
    post.write('x');
    await new Promise((done) => setTimeout(done, 50));

    app.signals.emit('SIGTERM');

    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0), { timeout: 5_000 });
    post.destroy();
  });

  it('exits 1 at once on a second signal while work is running', async () => {
    const app = await start({ handle: () => new Promise<never>(() => {}) });
    await app.deliver();

    app.signals.emit('SIGINT');
    app.signals.emit('SIGINT');

    expect(app.exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(app.logged).toContain(
      `warn: Shutdown: SIGINT again, exiting now with work still running: ${KEY}`,
    );
    expect(app.stopReconcile).toHaveBeenCalledTimes(1);
  });

  it('exits 0 when there is nothing to finish', async () => {
    const app = await start();

    app.signals.emit('SIGTERM');

    await vi.waitFor(() => expect(app.exit).toHaveBeenCalledWith(0));
    expect(app.stopReconcile).toHaveBeenCalled();
  });
});
