/** The per-client limit (#60), over real connections from localhost. */
import { once } from 'node:events';
import type { Server } from 'node:http';
import { connect } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServerOptions } from '../src/server.js';
import { openPost, sign, startServer, stopServer } from './helpers.js';

const servers: Server[] = [];

async function start(options?: Partial<ServerOptions>) {
  const started = await startServer(undefined, options);
  servers.push(started.server);
  return started;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map(stopServer));
});

/** A request that stays in flight: its body never ends. */
const held = { 'content-length': 100, 'x-hub-signature-256': sign('never sent') };

const connections = (server: Server) =>
  new Promise<number>((done) => server.getConnections((_, count) => done(count)));

/** Opens `count` requests that stay in flight, and waits until the server has them. */
async function hold(port: number, server: Server, count: number) {
  let arrived = 0;
  const tally = () => void (arrived += 1);
  server.on('request', tally);
  const posts = Array.from({ length: count }, () => {
    const post = openPost(port, held);
    post.post.write('x');
    return post;
  });
  await vi.waitFor(() => expect(arrived).toBe(count));
  server.off('request', tally);
  return posts;
}

describe('requests from one address', () => {
  it('answers 429 above 16 in flight by default', async () => {
    const { port, server, deliver } = await start();
    const posts = await hold(port, server, 16);

    const refused = openPost(port, held);
    expect(await refused.status).toBe(429);
    refused.post.destroy();
    expect((await deliver()).status).toBe(429);
    posts.forEach(({ post }) => post.destroy());
  });

  it('counts a request off when its sender gives up', async () => {
    const { port, server, deliver } = await start({ maxClientRequests: 2 });
    const posts = await hold(port, server, 2);
    expect((await deliver()).status).toBe(429);

    posts.forEach(({ post }) => post.destroy());

    await vi.waitFor(async () => expect((await deliver()).status).toBe(202));
  });

  it('counts a request off once it is answered, however many there are in turn', async () => {
    const { deliver } = await start({ maxClientRequests: 1 });

    for (const id of ['a', 'b', 'c']) expect((await deliver({ id })).status).toBe(202);
    expect((await deliver({ signature: sign('other') })).status).toBe(401);
    expect((await deliver({ id: 'd' })).status).toBe(202);
  });

  it('counts off requests that were waiting behind another on a connection that closed', async () => {
    const { port, server, deliver } = await start({ maxClientRequests: 2 });
    let arrived = 0;
    server.on('request', () => void (arrived += 1));
    // Two requests sent without waiting. The first one's answer closes the connection, and the
    // second one's, which waits behind it, is never sent.
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => {});
    socket.resume();
    const head = (signature: string, length: number) =>
      `POST /webhooks HTTP/1.1\r\nhost: x\r\ncontent-length: ${length}\r\n` +
      `x-hub-signature-256: ${signature}\r\n\r\n`;
    socket.write(`${head(sign('other'), 1)}a${head(sign('b'), 100)}b`);
    await once(socket, 'close');
    expect(arrived).toBe(2);
    await vi.waitFor(async () => expect(await connections(server)).toBe(0));

    // Neither is still counted: with one in flight, there is room for another.
    const posts = await hold(port, server, 1);
    expect((await deliver()).status).toBe(202);
    posts.forEach(({ post }) => post.destroy());
  });

  it('does not limit the health check', async () => {
    const { port, server, url } = await start({ maxClientRequests: 1 });
    const posts = await hold(port, server, 1);

    expect((await fetch(`${url}/healthz`)).status).toBe(200);
    posts.forEach(({ post }) => post.destroy());
  });

  it('takes no notice of X-Forwarded-For', async () => {
    const { port, server } = await start({ maxClientRequests: 1 });
    const posts = await hold(port, server, 1);

    const other = openPost(port, { ...held, 'x-forwarded-for': '203.0.113.9' });
    expect(await other.status).toBe(429);
    other.post.destroy();
    posts.forEach(({ post }) => post.destroy());
  });

  it('refuses a limit that is not a whole number of at least 1', async () => {
    await expect(startServer(undefined, { maxClientRequests: 0 })).rejects.toThrow(
      'Not a usable request limit',
    );
  });
});
