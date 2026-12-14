import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { GitHubClient, Logger } from '@mishka-release/core';
import { releaseKey } from '../src/queue.js';
import { HandlerRegistry, type Handler, type WebhookPayload } from '../src/registry.js';
import { createServer, type ServerOptions } from '../src/server.js';

export const SECRET = 'fake-webhook-secret';
export const CLIENT = {} as GitHubClient;

export const sign = (body: string | Buffer, secret = SECRET): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

export function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

/** Lets every promise chain that can run do so. */
export const settle = (): Promise<void> => new Promise((done) => setImmediate(done));

export function captureLogger(): { logger: Logger; lines: string[] } {
  const lines: string[] = [];
  const write = (level: string) => (message: string) => void lines.push(`${level}: ${message}`);
  return {
    logger: {
      debug: write('debug'),
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
    },
    lines,
  };
}

export const issueEvent = (number: number): WebhookPayload => ({
  action: 'edited',
  installation: { id: 7001 },
  repository: { full_name: 'acme/Meta' },
  issue: { number, title: 'payload-marker' },
});

export const issueKeys: Handler['keyOf'] = async (_eventName, payload) => [
  releaseKey(
    (payload['repository'] as { full_name: string }).full_name,
    (payload['issue'] as { number: number }).number,
  ),
];

export interface Delivery {
  payload?: unknown;
  /** Sent in place of the JSON of `payload`. */
  body?: string | Buffer;
  id?: string | null;
  event?: string | null;
  signature?: string | null;
}

/** A server on an ephemeral port of localhost, with one `issues` handler. */
export async function startServer(
  handle: Handler['handle'] = async () => {},
  options: Partial<ServerOptions> = {},
) {
  const { logger, lines } = captureLogger();
  const handlers = new HandlerRegistry().on('issues', '*', { keyOf: issueKeys, handle });
  const server = createServer({
    secret: SECRET,
    handlers,
    clientFor: async () => CLIENT,
    logger,
    ...options,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;

  async function deliver(delivery: Delivery = {}) {
    const { payload = issueEvent(42), id = 'abc', event = 'issues' } = delivery;
    const body = delivery.body ?? JSON.stringify(payload);
    const signature = delivery.signature === undefined ? sign(body) : delivery.signature;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (id !== null) headers['x-github-delivery'] = id;
    if (event !== null) headers['x-github-event'] = event;
    if (signature !== null) headers['x-hub-signature-256'] = signature;
    const response = await fetch(`${url}/webhooks`, {
      method: 'POST',
      headers,
      body: new Uint8Array(Buffer.from(body)),
    });
    return { status: response.status, text: await response.text() };
  }

  return { server, port, url, lines, deliver };
}

export async function stopServer(server: Server): Promise<void> {
  server.closeAllConnections();
  server.close();
  await once(server, 'close');
}

/**
 * A POST whose body is written piece by piece. `status` resolves with the answer's status, even
 * when the server stops reading before the body is all sent.
 */
export function openPost(port: number, headers: Record<string, string | number>) {
  const post = request({ host: '127.0.0.1', port, path: '/webhooks', method: 'POST', headers });
  const status = new Promise<number | 'closed'>((done) => {
    post.on('response', (response) => {
      response.resume();
      done(response.statusCode!);
    });
    post.on('error', () => done('closed'));
    post.on('close', () => done('closed'));
  });
  post.flushHeaders();
  return { post, status };
}
