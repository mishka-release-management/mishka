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
import type { Logger } from '@mishka-release/core';
import { MAX_TIMEOUT_MS, withDeadline } from './deadline.js';
import { DeliveryLog } from './deliveries.js';
import { describeError } from './describe.js';
import { ReleaseQueue } from './queue.js';
import {
  installationOf,
  type ClientFor,
  type Handler,
  type HandlerRegistry,
  type WebhookPayload,
} from './registry.js';
import { isSignature, verifySignature } from './verify.js';

const MEBIBYTE = 1024 * 1024;
/** GitHub's largest payload. */
export const MAX_BODY_BYTES = 25 * MEBIBYTE;
/** This much of every body is read whatever else is being read, so usual deliveries get in. */
const UNSHARED_BODY_BYTES = MEBIBYTE;
/** What all the bodies being read may hold beyond that, between them. */
const SHARED_BODY_BYTES = 100 * MEBIBYTE;
const MAX_CONNECTIONS = 128;
/** How many requests one address may have in flight. */
export const DEFAULT_MAX_CLIENT_REQUESTS = 16;
/** What a client is told to wait while the server shuts down, or while it has too many. */
const DRAINING_RETRY_SECONDS = 10;
const LIMITED_RETRY_SECONDS = 1;
const HEADERS_TIMEOUT_MS = 10_000;
const REQUEST_TIMEOUT_MS = 30_000;
const KEEP_ALIVE_TIMEOUT_MS = 5_000;
export const HANDLER_TIMEOUT_MS = 5 * 60 * 1000;
/** Shorter than a handler's: events that arrive later wait for it before they are queued. */
const KEY_OF_TIMEOUT_MS = 30_000;

/** Neither header is covered by the signature, and both are logged: only these shapes pass. */
const DELIVERY_ID = /^[\w-]{1,100}$/;
const EVENT_NAME = /^[a-z0-9_]{1,100}$/;

export interface ServerOptions {
  /** The webhook secret. */
  secret: string;
  handlers: HandlerRegistry;
  clientFor: ClientFor;
  logger: Logger;
  /** Shared with whatever else works on releases, such as the reconcile; its own by default. */
  queue?: ReleaseQueue;
  /** Milliseconds since the epoch; replaces `Date.now`, for tests. */
  now?: () => number;
  /** How long one run of a handler may take; five minutes by default. */
  handlerTimeoutMs?: number;
  /** How long `keyOf`, with the client it needs, may take; 30 seconds by default. */
  keyOfTimeoutMs?: number;
  /** Replaces the shared body budget, for tests. */
  sharedBodyBytes?: number;
  /** How many requests one address may have in flight; 16 by default. */
  maxClientRequests?: number;
}

export type AppServer = Server & {
  /**
   * From now on, webhooks and the health check are answered 503. Resolves once every webhook
   * request that arrived before has been answered, or dropped by its sender. The server still
   * listens, so that what arrives meanwhile is told to come back; closing it is the caller's.
   */
  drain(): Promise<void>;
};

/** A request that is answered with a status and nothing else. */
class Rejected extends Error {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string> = {},
  ) {
    super(`HTTP ${status}`);
  }
}

export function createServer(options: ServerOptions): AppServer {
  const {
    secret,
    handlers,
    clientFor,
    logger,
    handlerTimeoutMs = HANDLER_TIMEOUT_MS,
    keyOfTimeoutMs = KEY_OF_TIMEOUT_MS,
    sharedBodyBytes = SHARED_BODY_BYTES,
    maxClientRequests = DEFAULT_MAX_CLIENT_REQUESTS,
  } = options;
  // Anyone can sign with an empty secret.
  if (!secret) throw new Error('The webhook secret is empty.');
  for (const ms of [handlerTimeoutMs, keyOfTimeoutMs]) {
    if (!(ms >= 1 && ms <= MAX_TIMEOUT_MS)) throw new Error(`Not a usable timeout: ${ms} ms.`);
  }
  if (!(Number.isSafeInteger(maxClientRequests) && maxClientRequests >= 1)) {
    throw new Error(`Not a usable request limit: ${maxClientRequests}.`);
  }

  const deliveries = new DeliveryLog(options.now ? { now: options.now } : {});
  const queue = options.queue ?? new ReleaseQueue();
  let sharedInUse = 0;
  /** Counts deliveries, so that tasks for one release can be queued in arrival order. */
  let arrivals = 0;
  /**
   * Tasks whose keys are known, waiting for the end of the tick: for each key, those of the
   * deliveries that resolved together, which are queued in arrival order (#138).
   */
  const resolved = new Map<string, { order: [number, number]; start: () => void }[]>();
  let flushing = false;

  /** Queues the tasks of every key, those that arrived first first. */
  function flushResolved(): void {
    flushing = false;
    const batches = [...resolved.values()];
    resolved.clear();
    for (const batch of batches) {
      batch.sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
      for (const { start } of batch) start();
    }
  }

  /** Settles once `start` has run. */
  function submit(key: string, order: [number, number], start: () => void): Promise<void> {
    return new Promise((resolve) => {
      const batch = resolved.get(key) ?? [];
      batch.push({
        order,
        start: () => {
          start();
          resolve();
        },
      });
      resolved.set(key, batch);
      if (!flushing) {
        flushing = true;
        queueMicrotask(flushResolved);
      }
    });
  }
  let draining = false;
  /** The webhook requests that are not answered yet, and who waits for there to be none. */
  let receiving = 0;
  const received: (() => void)[] = [];
  const inFlight = new Map<string, number>();

  function checkReceived(): void {
    if (receiving > 0) return;
    for (const resolve of received.splice(0)) resolve();
  }

  /**
   * Counts a request against its sender's address until it is answered or its connection
   * closes, or refuses it with 429. The address is the connection's own: what a proxy says in
   * `X-Forwarded-For` can be written by anyone.
   */
  function admit(request: IncomingMessage, response: ServerResponse): void {
    const address = request.socket.remoteAddress ?? '';
    const count = inFlight.get(address) ?? 0;
    if (count >= maxClientRequests) {
      throw new Rejected(429, { 'retry-after': String(LIMITED_RETRY_SECONDS) });
    }
    inFlight.set(address, count + 1);
    receiving += 1;
    // A response closes once it is sent, or once its connection has gone.
    const release = () => {
      const left = inFlight.get(address)! - 1;
      if (left > 0) inFlight.set(address, left);
      else inFlight.delete(address);
      receiving -= 1;
      checkReceived();
    };
    response.once('close', release);
  }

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

  /** Queues the event's handlers. It never throws, and nothing it starts rejects. */
  function dispatch(eventName: string, deliveryId: string, payload: WebhookPayload): void {
    const from = `Delivery ${deliveryId} (${eventName})`;
    const failed = (what: string) => (error: unknown) =>
      logger.error(`${from}: ${what} failed: ${describeError(error, [secret])}`);

    const matched = handlers.match(eventName, payload['action']);
    if (matched.length === 0) {
      logger.debug(`${from}: no handler`);
      return;
    }
    const installation = installationOf(payload);
    if (installation === undefined) {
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

    // Held until the releases are known and queued, so that a shutdown waits for this too.
    const release = queue.hold(`delivery ${deliveryId}`);
    const arrival = (arrivals += 1);
    // Every lookup starts at once, so a slow one delays only the releases it names. A delivery
    // whose lookup is still running does not hold back later ones: a handler reads the release
    // from GitHub when its turn comes, so running after a later event only repeats the work.
    // A lookup that failed or timed out has nothing to queue, which frees its place.
    const queuedAll = matched.map(async (handler, index) => {
      const result = await find(handler);
      if (!result) return;
      const { client, keys } = result;
      const started: Promise<void>[] = [];
      for (const key of keys) {
        started.push(
          submit(key, [arrival, index], () => {
            queue
              .run(key, () =>
                withDeadline(handlerTimeoutMs, (signal) =>
                  handler.handle({
                    eventName,
                    payload,
                    deliveryId,
                    key,
                    client,
                    signal,
                  }),
                ),
              )
              .catch(failed(`the handler for ${key}`));
          }),
        );
      }
      await Promise.all(started);
    });
    void Promise.all(queuedAll).catch(failed('queueing')).finally(release);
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
    if (draining) {
      throw new Rejected(503, { 'retry-after': String(DRAINING_RETRY_SECONDS) });
    }
    // The health check is not limited: it reads nothing, and behind a proxy on the same host it
    // would share its address with every delivery.
    if (method === 'GET') send(response, 200, { ok: true });
    else {
      admit(request, response);
      await webhook(request, response);
    }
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
        if (rejected.status === 500)
          logger.error(`Request failed: ${describeError(error, [secret])}`);
        if (rejected.status === 401) logger.warn('Rejected a request with no valid signature');
        if (response.headersSent) return;
        // Closing the connection discards whatever of the body has not been read.
        response.writeHead(rejected.status, { ...rejected.headers, connection: 'close' }).end();
      });
    },
  );
  server.maxConnections = MAX_CONNECTIONS;
  return Object.assign(server, {
    drain(): Promise<void> {
      draining = true;
      return new Promise<void>((resolve) => {
        received.push(resolve);
        checkReceived();
      });
    },
  });
}

function send(response: ServerResponse, status: number, body?: object): void {
  if (body) response.writeHead(status, { 'content-type': 'application/json' });
  else response.writeHead(status);
  response.end(body && JSON.stringify(body));
}
