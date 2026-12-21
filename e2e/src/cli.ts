/** Runs the `mishka` CLI built from this checkout, as the test user would in a terminal. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { REPO_ROOT, requireBuilt } from './settings.js';

export const CLI_BIN = join(REPO_ROOT, 'packages', 'cli', 'dist', 'main.js');

export interface CliResult {
  command: string;
  code: number;
  stdout: string;
  stderr: string;
}

/** Splits a command line as a shell would for the simple quoting the scenarios use. */
export function splitArgs(line: string): string[] {
  const args: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of line.matchAll(pattern)) args.push(match[1] ?? match[2] ?? match[3]!);
  return args;
}

export interface CliOptions {
  cwd: string;
  token: string;
  env?: Record<string, string>;
  timeoutMs?: number;
}

/** Runs `mishka <args>`; `line` may start with "mishka". Never throws on a non-zero exit. */
export function runCli(line: string, { cwd, token, env = {}, timeoutMs = 600_000 }: CliOptions) {
  const args = splitArgs(line);
  if (args[0] === 'mishka') args.shift();
  return new Promise<CliResult>((resolve, reject) => {
    const child = spawn(process.execPath, [requireBuilt(CLI_BIN, 'The mishka CLI'), ...args], {
      cwd,
      env: { ...process.env, GH_TOKEN: token, NO_COLOR: '1', CI: '1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code, signal) =>
      resolve({
        command: `mishka ${args.join(' ')}`,
        code: code ?? (signal ? 128 : 1),
        stdout,
        stderr,
      }),
    );
  });
}
