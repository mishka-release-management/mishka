/**
 * One App and one tunnel for the whole run, started in Vitest's global setup, instead of one
 * per suite. The suites run in worker processes, so they reach the App through a small control
 * server on localhost: start, stop, restart and logs, as the restart cases need.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createAppRunner, LOCAL_URL, waitHealthy, type AppRunner } from './app.js';
import type { Clients } from './github.js';
import type { Settings } from './settings.js';
import { Timings } from './timing.js';
import { pointWebhook, startTunnel, tunnelFetch, type Tunnel } from './tunnel.js';

/** What the global setup hands to every suite. */
export interface RunApp {
  /** The control server, or nothing when attached to an App started by `up`. */
  controlUrl?: string;
  /** The URL GitHub delivers to, without `/webhooks`. */
  publicUrl: string;
}

export interface StartedRunApp extends RunApp {
  app: AppRunner;
  timings: Timings;
  stop(): Promise<void>;
}

export async function startRunApp(
  settings: Settings,
  clients: Pick<Clients, 'app'>,
): Promise<StartedRunApp> {
  const app = createAppRunner(settings);
  const timings = new Timings();
  if (!app.owned) {
    await timings.time('health', () => waitHealthy(LOCAL_URL, app));
    return { app, timings, publicUrl: LOCAL_URL, stop: async () => {} };
  }

  let tunnel: Tunnel | undefined;
  try {
    // The App and the tunnel start side by side.
    [, tunnel] = await timings.time('app + tunnel', () =>
      Promise.all([app.start(), startTunnel(settings.tunnel ? { named: settings.tunnel } : {})]),
    );
    // The App itself first, so a broken App is not blamed on the tunnel.
    await timings.time('health', () => waitHealthy(LOCAL_URL, app));
    await timings.time('webhook', () => pointWebhook(clients.app, tunnel!.url));
    await timings.time('tunnel health', () =>
      waitHealthy(tunnel!.url, app, { fetch: tunnelFetch }),
    );
  } catch (error) {
    await tunnel?.stop();
    await app.stop().catch(() => null);
    throw error;
  }

  const server = await serveControl(app);
  const { port } = server.address() as AddressInfo;
  return {
    app,
    timings,
    controlUrl: `http://127.0.0.1:${port}`,
    publicUrl: tunnel.url,
    stop: async () => {
      server.close();
      await tunnel?.stop();
      await app.stop().catch(() => null);
    },
  };
}

/** Serves `POST /start`, `POST /stop`, `POST /restart` and `GET /logs` for `app`. */
export function serveControl(app: AppRunner): Promise<Server> {
  const server = createServer((req, res) => {
    const answer = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const route = `${req.method} ${req.url}`;
    const action =
      route === 'POST /start'
        ? app.start().then(() => null)
        : route === 'POST /stop'
          ? app.stop()
          : route === 'POST /restart'
            ? app.restart()
            : route === 'GET /logs'
              ? app.logs()
              : undefined;
    if (!action) return answer(404, { error: `no route ${route}` });
    action.then(
      (result) => answer(200, { result }),
      (error: Error) => answer(500, { error: error.message }),
    );
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** The run's App, seen from a suite: every call goes to the control server. */
export class ControlledApp implements AppRunner {
  readonly owned = true;
  constructor(
    readonly mode: AppRunner['mode'],
    private readonly controlUrl: string,
    private readonly fetch: typeof globalThis.fetch = globalThis.fetch,
  ) {}

  private async call<T>(method: 'GET' | 'POST', path: string): Promise<T> {
    const response = await this.fetch(`${this.controlUrl}${path}`, { method });
    const body = (await response.json()) as { result?: T; error?: string };
    if (!response.ok) throw new Error(`The App's ${path.slice(1)} failed: ${body.error}`);
    return body.result as T;
  }

  start() {
    return this.call<void>('POST', '/start');
  }
  stop() {
    return this.call<number | null>('POST', '/stop');
  }
  restart() {
    return this.call<number | null>('POST', '/restart');
  }
  logs() {
    return this.call<string>('GET', '/logs');
  }
}
