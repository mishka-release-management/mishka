import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { finished } from 'node:stream';
import type { CliContext } from './context.js';
import { InterruptedError, UsageError } from './errors.js';

/** How long the person has to confirm in the browser. */
export const MANIFEST_FLOW_TIMEOUT_MS = 10 * 60 * 1000;

export interface ManifestFlow<T> {
  /** GitHub's "new App" page, which the manifest is posted to. */
  action: string;
  /** The manifest, given where GitHub must send the browser back to. */
  manifest(redirectUrl: string): object;
  /** Called once, with the code of the first callback that carries this run's state. */
  complete(code: string): Promise<T>;
  /** Called with the start page's URL once the server listens. */
  ready(url: string): void;
  startTimer: CliContext['startTimer'];
  signals: CliContext['signals'];
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

/** Compares digests, which have one length, in constant time. */
function sameState(given: string, expected: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

function send(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    connection: 'close',
  });
  response.end(`<!doctype html><meta charset="utf-8"><title>Mishka</title>${body}\n`);
}

const message = (text: string) => `<p>${escapeHtml(text)}</p>`;

function startPage(action: string, manifest: object): string {
  return (
    `<form method="post" action="${escapeHtml(action)}">` +
    `<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">` +
    '<button type="submit">Continue to GitHub</button></form>' +
    '<script>document.forms[0].submit();</script>'
  );
}

/**
 * Runs GitHub's App manifest flow through a one-time server on this machine only: it serves a
 * page that posts the manifest to GitHub, then waits for GitHub to send the browser back.
 * Resolves with what `complete` returns.
 */
export async function runManifestFlow<T>(flow: ManifestFlow<T>): Promise<T> {
  const state = randomBytes(32).toString('hex');
  let origin = '';
  let accepted = false;
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const done = new Promise<T>((onValue, onError) => {
    resolve = onValue;
    reject = onError;
  });
  // It may fail before it is awaited below.
  done.catch(() => {});

  const stopWaiting: (() => void)[] = [];
  const stop = () => stopWaiting.splice(0).forEach((cancel) => cancel());

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // A page elsewhere that points its own name at 127.0.0.1 must not read the state.
    if (request.headers.host !== new URL(origin).host) {
      return send(response, 403, message('Forbidden.'));
    }
    const url = new URL(request.url ?? '/', origin);
    if (request.method !== 'GET') return send(response, 405, message('Method not allowed.'));
    if (url.pathname === '/') {
      const action = `${flow.action}?state=${state}`;
      return send(response, 200, startPage(action, flow.manifest(`${origin}/callback`)));
    }
    if (url.pathname !== '/callback') return send(response, 404, message('Not found.'));

    if (!sameState(url.searchParams.get('state') ?? '', state)) {
      return send(response, 400, message('The state does not match. Nothing was done.'));
    }
    const code = url.searchParams.get('code') ?? '';
    if (!/^[A-Za-z0-9_-]+$/.test(code)) {
      return send(response, 400, message('The code is missing or malformed.'));
    }
    if (accepted) return send(response, 409, message('This callback was already received.'));
    accepted = true;
    // GitHub has answered: from here the time limit and Ctrl-C no longer abandon the run.
    stop();

    try {
      const value = await flow.complete(code);
      finished(response, () => resolve(value));
      send(response, 200, message('The App was created. You can close this tab.'));
    } catch (error) {
      finished(response, () => reject(error));
      send(response, 500, message('Something went wrong. See the terminal.'));
    }
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      // Only a request that cannot be parsed gets here.
      if (!response.headersSent) send(response, 400, message('Bad request.'));
    });
  });
  await new Promise<void>((listening, failed) => {
    server.once('error', failed);
    server.listen(0, '127.0.0.1', listening);
  });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  stopWaiting.push(
    flow.startTimer(MANIFEST_FLOW_TIMEOUT_MS, () =>
      reject(new UsageError('Gave up after 10 minutes without an answer from GitHub.')),
    ),
  );
  const interrupt = () => reject(new InterruptedError('Stopped before GitHub answered.'));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    flow.signals.on(signal, interrupt);
    stopWaiting.push(() => flow.signals.off(signal, interrupt));
  }

  try {
    flow.ready(`${origin}/`);
    return await done;
  } finally {
    stop();
    server.close();
    server.closeAllConnections();
  }
}
