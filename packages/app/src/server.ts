/**
 * The App's HTTP server (#53). It faces the internet, so an unsigned request costs a bounded
 * amount of memory and time, and no secret, signature or payload is logged or sent back.
 */
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { Logger } from '@mishka/core';
import { MAX_TIMEOUT_MS, withDeadline } from './deadline.js';
import { DeliveryLog } from './deliveries.js';
import { ReleaseQueue } from './queue.js';
import type { ClientFor, Handler, HandlerRegistry, WebhookPayload } from './registry.js';
import { isSignature, verifySignature } from './verify.js';

const MEBIBYTE = 1024 * 1024;
/** GitHub's largest payload. */
export const MAX_BODY_BYTES = 25 * MEBIBYTE;
/** This much of every body is read whatever else is being read, so usual deliveries get in. */
const UNSHARED_BODY_BYTES = MEBIBYTE;
/** What all the bodies being read may hold beyond that, between them. */
const SHARED_BODY_BYTES = 100 * MEBIBYTE;
const MAX_CONNECTIONS = 128;
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
const HANDLER_TIMEOUT_MS = 5 * 60 * 1000;
/** Shorter than a handler's: events that arrive later wait for it before they are queued. */
const KEY_OF_TIMEOUT_MS = 30_000;

/** Neither header is covered by the signature, and both are logged: only these shapes pass. */
const DELIVERY_ID = /^[\w-]{1,100}$/;
const EVENT_NAME = /^[a-z0-9_]{1,100}$/;

/** Redacted from a handler's error, along with the webhook secret. */
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /(?:gh[pousr]|github_pat)_[\w.-]+/g,
  /sha256=[0-9a-f]+/g,
];
const MAX_ERROR_LENGTH = 500;

export interface ServerOptions {
  /** The webhook secret. */
  secret: string;
  handlers: HandlerRegistry;
  clientFor: ClientFor;
  logger: Logger;
  /** Milliseconds since the epoch; replaces `Date.now`, for tests. */
  now?: () => number;
  /** How long one run of a handler may take; five minutes by default. */
  handlerTimeoutMs?: number;
  /** How long `keyOf`, with the client it needs, may take; 30 seconds by default. */
  keyOfTimeoutMs?: number;
  /** Replaces the shared body budget, for tests. */
  sharedBodyBytes?: number;
}

/** A request that is answered with a status and nothing else. */
class Rejected extends Error {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string> = {},
  ) {
    super(`HTTP ${status}`);
  }
}

export function createServer(options: ServerOptions): Server {
  const {
    secret,
    handlers,
    clientFor,
    logger,
    handlerTimeoutMs = HANDLER_TIMEOUT_MS,
    keyOfTimeoutMs = KEY_OF_TIMEOUT_MS,
    sharedBodyBytes = SHARED_BODY_BYTES,
  } = options;
  // Anyone can sign with an empty secret.
  if (!secret) throw new Error('The webhook secret is empty.');
  for (const ms of [handlerTimeoutMs, keyOfTimeoutMs]) {
    if (!(ms >= 1 && ms <= MAX_TIMEOUT_MS)) throw new Error(`Not a usable timeout: ${ms} ms.`);
  }

  const deliveries = new DeliveryLog(options.now ? { now: options.now } : {});
  const queue = new ReleaseQueue();
  let sharedInUse = 0;
  /** Settles once every event so far is queued, and never rejects. */
  let queued: Promise<void> = Promise.resolve();

  async function readBody(request: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let size = 0;
    let shared = 0;
    try {
      // Stopping early must leave the socket open, to answer on.
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY_BYTES) throw new Rejected(413);
        const more = Math.max(0, size - UNSHARED_BODY_BYTES) - shared;
        if (more > 0) {
          if (sharedInUse + more > sharedBodyBytes) {
            throw new Rejected(503, { 'retry-after': '60' });
          }
          shared += more;
          sharedInUse += more;
        }
        chunks.push(chunk as Buffer);
      }
      return Buffer.concat(chunks, size);
    } finally {
      sharedInUse -= shared;
    }
  }

  function describe(error: unknown): string {
    let text: string;
    try {
      // Never the stack or the cause, which carry whatever the thrower had at hand.
      text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    } catch {
      return 'an error that cannot be printed';
    }
    for (const shape of SECRET_SHAPES) text = text.replace(shape, '[REDACTED]');
    return text
      .replaceAll(secret, '[REDACTED]')
      .replace(/\p{Cc}+/gu, ' ')
      .slice(0, MAX_ERROR_LENGTH);
  }

  /** Queues the event's handlers. It never throws, and nothing it starts rejects. */
  function dispatch(eventName: string, deliveryId: string, payload: WebhookPayload): void {
    const from = `Delivery ${deliveryId} (${eventName})`;
    const failed = (what: string) => (error: unknown) =>
      logger.error(`${from}: ${what} failed: ${describe(error)}`);

    const matched = handlers.match(eventName, payload['action']);
    if (matched.length === 0) {
      logger.debug(`${from}: no handler`);
      return;
    }
    const installation = (payload['installation'] as { id?: unknown } | null | undefined)?.id;
    if (typeof installation !== 'number' || !Number.isSafeInteger(installation)) {
      logger.warn(`${from}: ignored, as it names no installation`);
      return;
    }

    /** The releases one handler has to run for, or nothing if they could not be found. */
    const find = async (handler: Handler) => {
      try {
        return await withDeadline(keyOfTimeoutMs, async (signal) => {
          const client = await clientFor(installation);
          signal.throwIfAborted();
          const keys = await handler.keyOf(eventName, payload, client, signal);
          // A string would be taken apart into one release per character.
          if (!Array.isArray(keys)) throw new TypeError('keyOf did not return an array');
          if (keys.length === 0) logger.debug(`${from}: concerns no release`);
          return { handler, client, keys: new Set<string>(keys) };
        });
      } catch (error) {
        failed('finding the releases')(error);
        return undefined;
      }
    };

    // The releases are looked up at once, but queued only after those of every earlier event:
    // until those are known, any of them might be the same release as one of these.
    const found = Promise.all(matched.map(find));
    queued = queued.then(async () => {
      for (const result of await found) {
        if (!result) continue;
        const { handler, client, keys } = result;
        for (const key of keys) {
          queue
            .run(key, () =>
              withDeadline(handlerTimeoutMs, (signal) =>
                handler.handle({ eventName, payload, deliveryId, key, client, signal }),
              ),
            )
            .catch(failed(`the handler for ${key}`));
        }
      }
    });
    queued = queued.catch(failed('queueing'));
  }

  async function webhook(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (Number(request.headers['content-length']) > MAX_BODY_BYTES) throw new Rejected(413);
    const signature = request.headers['x-hub-signature-256'];
    // Without something shaped like a signature, the body is not worth reading.
    if (!isSignature(signature)) throw new Rejected(401);

    const body = await readBody(request);
    if (!verifySignature(secret, body, signature)) throw new Rejected(401);

    let payload: unknown;
    try {
      payload = JSON.parse(body.toString('utf8'));
    } catch {
      throw new Rejected(400);
    }
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      throw new Rejected(400);
    }

    const deliveryId = request.headers['x-github-delivery'];
    const eventName = request.headers['x-github-event'];
    if (typeof deliveryId !== 'string' || !DELIVERY_ID.test(deliveryId)) throw new Rejected(400);
    if (typeof eventName !== 'string' || !EVENT_NAME.test(eventName)) throw new Rejected(400);

    // Accepted here, not when the handlers finish, so that a redelivery meanwhile is ignored.
    if (!deliveries.accept(deliveryId)) {
      send(response, 200, { duplicate: true });
      return;
    }
    send(response, 202);
    dispatch(eventName, deliveryId, payload as WebhookPayload);
  }

  async function route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = request.url?.split('?', 1)[0];
    const method = path === '/webhooks' ? 'POST' : path === '/healthz' ? 'GET' : undefined;
    if (!method) throw new Rejected(404);
    if (request.method !== method) throw new Rejected(405, { allow: method });
    if (method === 'GET') send(response, 200, { ok: true });
    else await webhook(request, response);
  }

  const server = createHttpServer(
    {
      headersTimeout: HEADERS_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
      keepAliveTimeout: KEEP_ALIVE_TIMEOUT_MS,
      // How often the two timeouts above are enforced.
      connectionsCheckingInterval: 1_000,
    },
    (request, response) => {
      route(request, response).catch((error: unknown) => {
        // The sender went away, or was too slow: there is nobody to answer.
        if (request.destroyed && !request.complete) return;
        const rejected = error instanceof Rejected ? error : new Rejected(500);
        if (rejected.status === 500) logger.error(`Request failed: ${describe(error)}`);
        if (rejected.status === 401) logger.warn('Rejected a request with no valid signature');
        if (response.headersSent) return;
        // Closing the connection discards whatever of the body has not been read.
        response.writeHead(rejected.status, { ...rejected.headers, connection: 'close' }).end();
      });
    },
  );
  server.maxConnections = MAX_CONNECTIONS;
  return server;
}

function send(response: ServerResponse, status: number, body?: object): void {
  if (body) response.writeHead(status, { 'content-type': 'application/json' });
  else response.writeHead(status);
  response.end(body && JSON.stringify(body));
}
