/**
 * The App the run talks to. In CI it is the image built from this checkout; locally it is the
 * workspace build run with Node; with `attach`, it is an App that `up` already started. The
 * restart cases (E5, E6, E9) stop and start it through this one interface.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { REPO_ROOT, requireBuilt, type AppMode, type Settings } from './settings.js';
import { waitFor, type Clock } from './wait.js';

const run = promisify(execFile);

export const APP_PORT = 3000;
export const LOCAL_URL = `http://127.0.0.1:${APP_PORT}`;
const CONTAINER = 'mishka-e2e-app';

export interface AppRunner {
  readonly mode: AppMode;
  /** Whether this run may stop and start the App. */
  readonly owned: boolean;
  start(): Promise<void>;
  /** Stops the App the way a host does: SIGTERM, then the exit code. */
  stop(): Promise<number | null>;
  restart(): Promise<number | null>;
  /** Everything the App has logged so far. */
  logs(): Promise<string>;
}

export class NotOwnedError extends Error {
  override readonly name = 'NotOwnedError';
}

function appEnv(settings: Settings): Record<string, string> {
  return {
    MISHKA_APP_ID: settings.app.id,
    MISHKA_PRIVATE_KEY: settings.app.privateKey,
    MISHKA_WEBHOOK_SECRET: settings.app.webhookSecret,
    PORT: String(APP_PORT),
  };
}

class ProcessApp implements AppRunner {
  readonly mode = 'process' as const;
  readonly owned = true;
  private child: ChildProcess | undefined;
  private output = '';

  constructor(
    private readonly settings: Settings,
    private readonly echo: boolean,
  ) {}

  async start() {
    if (this.child) return;
    const child = spawn(
      process.execPath,
      [requireBuilt(join(REPO_ROOT, 'packages', 'app', 'dist', 'main.js'), 'The App')],
      {
        env: { ...process.env, ...appEnv(this.settings) },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const take = (chunk: Buffer) => {
      this.output += chunk;
      if (this.echo) process.stdout.write(chunk);
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('exit', () => {
      if (this.child === child) this.child = undefined;
    });
    this.child = child;
  }

  async stop() {
    const child = this.child;
    if (!child) return null;
    const exited = new Promise<number | null>((resolve) =>
      child.once('exit', (code) => resolve(code)),
    );
    child.kill('SIGTERM');
    return exited;
  }

  async restart() {
    const code = await this.stop();
    await this.start();
    return code;
  }

  async logs() {
    return this.output;
  }
}

class ContainerApp implements AppRunner {
  readonly mode = 'container' as const;
  readonly owned = true;

  constructor(private readonly settings: Settings) {}

  async start() {
    await run('docker', ['rm', '--force', CONTAINER]).catch(() => undefined);
    const env = Object.entries(appEnv(this.settings)).flatMap(([key]) => ['-e', key]);
    await run(
      'docker',
      [
        'run',
        '--detach',
        '--name',
        CONTAINER,
        '--publish',
        `127.0.0.1:${APP_PORT}:3000`,
        ...env,
        this.settings.image,
      ],
      { env: { ...process.env, ...appEnv(this.settings) } },
    );
  }

  async stop() {
    await run('docker', ['stop', '--time', '15', CONTAINER]).catch(() => undefined);
    const { stdout } = await run('docker', [
      'inspect',
      '--format',
      '{{.State.ExitCode}}',
      CONTAINER,
    ]).catch(() => ({ stdout: '' }));
    return stdout.trim() === '' ? null : Number(stdout.trim());
  }

  async restart() {
    const code = await this.stop();
    await run('docker', ['start', CONTAINER]);
    return code;
  }

  async logs() {
    const { stdout, stderr } = await run('docker', ['logs', CONTAINER], {
      maxBuffer: 64 * 1024 * 1024,
    }).catch(() => ({ stdout: '', stderr: '' }));
    return stdout + stderr;
  }
}

class AttachedApp implements AppRunner {
  readonly mode = 'attach' as const;
  readonly owned = false;
  async start() {}
  async stop(): Promise<number | null> {
    throw new NotOwnedError('This run attached to an App started by `up`, so it cannot stop it');
  }
  async restart(): Promise<number | null> {
    return this.stop();
  }
  async logs() {
    return '(the App was started by `up`; its log is in that terminal)';
  }
}

export function createAppRunner(settings: Settings, { echo = false } = {}): AppRunner {
  switch (settings.appMode) {
    case 'container':
      return new ContainerApp(settings);
    case 'attach':
      return new AttachedApp();
    default:
      return new ProcessApp(settings, echo);
  }
}

export class AppNotHealthyError extends Error {
  override readonly name = 'AppNotHealthyError';
}

/**
 * Waits until `<base>/healthz` answers 200. On a timeout the error carries the App's log, so a
 * failed start explains itself.
 */
export async function waitHealthy(
  base: string,
  app: Pick<AppRunner, 'logs'>,
  {
    timeoutMs = 60_000,
    fetch = globalThis.fetch,
    clock,
  }: { timeoutMs?: number; fetch?: typeof globalThis.fetch; clock?: Clock } = {},
): Promise<void> {
  try {
    await waitFor(
      async () => (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(5000) })).status,
      (status) => status === 200,
      {
        what: `${base}/healthz to answer 200`,
        timeoutMs,
        intervalMs: 1000,
        ...(clock ? { clock } : {}),
      },
    );
  } catch (error) {
    const log = await app.logs();
    throw new AppNotHealthyError(
      `${(error as Error).message}\n--- App log ---\n${log.slice(-8000)}`,
    );
  }
}
