/**
 * Checks, once before any suite, everything a run needs on this machine, and reports every
 * problem together, so a missing tool fails the run in a second instead of each suite.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readSettings, REPO_ROOT, SettingsError, type Settings } from './settings.js';

const run = promisify(execFile);

export class PreflightError extends Error {
  override readonly name = 'PreflightError';
}

/** Whether `command args` runs; the default runs it for real. */
export type Probe = (command: string, args: string[]) => Promise<boolean>;

const probe: Probe = (command, args) =>
  run(command, args, { timeout: 15_000 }).then(
    () => true,
    () => false,
  );

const INSTALL_CLOUDFLARED =
  'cloudflared is not installed or not on PATH. Install it (`brew install cloudflared` on a Mac), or set E2E_CLOUDFLARED to its path.';

export async function preflight(
  env: NodeJS.ProcessEnv = process.env,
  {
    check = probe,
    exists = existsSync,
    sandboxTool = true,
  }: { check?: Probe; exists?: (path: string) => boolean; sandboxTool?: boolean } = {},
): Promise<Settings> {
  let settings: Settings;
  try {
    settings = readSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) throw new PreflightError(error.message, { cause: error });
    throw error;
  }

  const problems: string[] = [];
  const built = (path: string, what: string) => {
    if (!exists(join(REPO_ROOT, path)))
      problems.push(`${what} is not built (${path}). Run \`pnpm build\`.`);
  };
  built('packages/cli/dist/main.js', 'The mishka CLI');

  const tool = join(settings.sandboxSetupDir, 'dist', 'cli.js');
  if (sandboxTool && !exists(tool)) {
    problems.push(
      `No built sandbox tool at ${tool}. Point E2E_SANDBOX_SETUP_DIR at your mishka-demo/sandbox-setup checkout and run \`npm ci && npm run build\` there.`,
    );
  }

  if (settings.appMode !== 'attach') {
    if (!(await check(env.E2E_CLOUDFLARED ?? 'cloudflared', ['--version']))) {
      problems.push(INSTALL_CLOUDFLARED);
    }
  }
  if (settings.appMode === 'process') built('packages/app/dist/main.js', 'The App');
  if (settings.appMode === 'container') {
    if (!(await check('docker', ['image', 'inspect', settings.image]))) {
      problems.push(
        `Docker image ${settings.image} not found, or Docker is not running. Build it with \`docker build --tag ${settings.image} .\` from the repo root.`,
      );
    }
  }

  if (problems.length > 0) {
    throw new PreflightError(
      `The e2e run cannot start:\n${problems.map((problem) => `  - ${problem}`).join('\n')}\nSee docs/contributing/e2e.md.`,
    );
  }
  return settings;
}
