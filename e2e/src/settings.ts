/**
 * The harness's settings, from the environment or `e2e/.env`. Every check that needs no network
 * happens here, so a run with a missing setting stops before it touches GitHub.
 */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AppMode = 'process' | 'container' | 'attach';

export interface Settings {
  /** The sandbox org, such as "mishka-demo". */
  org: string;
  /** The test user's token: the CLI runs with it and every "I" step acts as it. */
  token: string;
  /** A second org member's token, for the `@second-account` cases. */
  secondToken?: string;
  app: {
    id: string;
    privateKey: string;
    webhookSecret: string;
    /** The App's slug; its bot posts as `<slug>[bot]`. */
    slug: string;
  };
  appMode: AppMode;
  /** The image the container mode runs. */
  image: string;
  /** A built checkout of mishka-demo/sandbox-setup. */
  sandboxSetupDir: string;
  /** How long a wait for the App polls, in milliseconds. */
  waitMs: number;
  /** How long "nothing happens" is watched, in milliseconds. */
  quietMs: number;
  /** How long a wait for a deploy run polls, in milliseconds. */
  deployWaitMs: number;
  /** A named Cloudflare tunnel to use instead of a quick tunnel, when both settings are set. */
  tunnel?: { token: string; url: string };
  /** Whether each suite resets the sandbox first. Off only to rerun cases quickly. */
  reset: boolean;
  /** Steps at least this slow are printed with their time, in milliseconds. */
  slowStepMs: number;
}

export class SettingsError extends Error {
  override readonly name = 'SettingsError';
}

/** `~/x` is the home folder's `x`, as in a shell. */
export const expandHome = (path: string) =>
  path === '~' || path.startsWith('~/') ? homedir() + path.slice(1) : path;

/** Fails with the fix when a workspace build the run needs is missing. */
export function requireBuilt(file: string, what: string): string {
  if (!existsSync(file))
    throw new SettingsError(`${what} is not built (${file}). Run \`pnpm build\` first.`);
  return file;
}

/** The repository root, whatever the working directory. */
export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const E2E_DIR = fileURLToPath(new URL('../', import.meta.url));
export const ENV_FILE = resolve(E2E_DIR, '.env');

/** Loads `e2e/.env` into `process.env` once, without overriding what is already set. */
export function loadEnvFile(file = ENV_FILE): void {
  if (existsSync(file)) process.loadEnvFile(file);
}

const MODES: readonly AppMode[] = ['process', 'container', 'attach'];

function seconds(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback * 1000;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new SettingsError(`${name} must be a positive number of seconds, not "${raw}"`);
  }
  return value * 1000;
}

/** @throws SettingsError naming the first missing or bad setting. */
export function readSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new SettingsError(`${name} is not set. See docs/contributing/e2e.md.`);
    return value;
  };
  const org = required('E2E_ORG');
  const appMode = (env.E2E_APP?.trim() || 'process') as AppMode;
  if (!MODES.includes(appMode)) {
    throw new SettingsError(`E2E_APP must be one of ${MODES.join(', ')}, not "${appMode}"`);
  }
  const secondToken = env.E2E_SECOND_GH_TOKEN?.trim();
  return {
    org,
    token: required('E2E_GH_TOKEN'),
    ...(secondToken ? { secondToken } : {}),
    app: {
      id: required('E2E_APP_ID'),
      privateKey: required('E2E_APP_PRIVATE_KEY'),
      webhookSecret: required('E2E_WEBHOOK_SECRET'),
      slug: required('E2E_APP_SLUG'),
    },
    appMode,
    image: env.E2E_IMAGE?.trim() || 'mishka-app:e2e',
    // A relative path is relative to e2e/, where .env lives.
    sandboxSetupDir: resolve(E2E_DIR, expandHome(required('E2E_SANDBOX_SETUP_DIR'))),
    waitMs: seconds(env, 'E2E_WAIT_SECONDS', 60),
    quietMs: seconds(env, 'E2E_QUIET_SECONDS', 20),
    deployWaitMs: seconds(env, 'E2E_DEPLOY_WAIT_SECONDS', 300),
    ...namedTunnel(env),
    reset: env.E2E_RESET?.trim().toLowerCase() !== 'false',
    slowStepMs: seconds(env, 'E2E_SLOW_STEP_SECONDS', 5),
  };
}

/** E2E_TUNNEL_TOKEN and E2E_WEBHOOK_URL together pick a named tunnel; one alone is a mistake. */
function namedTunnel(env: NodeJS.ProcessEnv): { tunnel?: { token: string; url: string } } {
  const token = env.E2E_TUNNEL_TOKEN?.trim();
  const webhook = env.E2E_WEBHOOK_URL?.trim();
  if (!token && !webhook) return {};
  if (!token || !webhook) {
    throw new SettingsError(
      `A named tunnel needs both E2E_TUNNEL_TOKEN and E2E_WEBHOOK_URL; only ${token ? 'E2E_TUNNEL_TOKEN' : 'E2E_WEBHOOK_URL'} is set. Unset both to use a quick tunnel.`,
    );
  }
  let url: URL;
  try {
    url = new URL(webhook);
  } catch {
    throw new SettingsError(`E2E_WEBHOOK_URL is not a URL: ${webhook}`);
  }
  if (url.protocol !== 'https:')
    throw new SettingsError('E2E_WEBHOOK_URL must start with https://');
  const base = `${url.origin}${url.pathname.replace(/\/webhooks\/?$/, '').replace(/\/$/, '')}`;
  return { tunnel: { token, url: base } };
}

/** The bot login the App posts as. */
export const botLogin = (settings: Pick<Settings, 'app'>) => `${settings.app.slug}[bot]`;

/** The sandbox's repos, as the sandbox tool names them. */
export const SERVICES = ['api', 'web', 'worker'] as const;
export type Service = (typeof SERVICES)[number];
export const metaRepo = (org: string) => `${org}/demo-meta`;
export const serviceRepo = (org: string, service: Service) => `${org}/demo-${service}`;
export const SANDBOX_TOPIC = 'mishka-sandbox';
