import { execFile as nodeExecFile, type ExecFileOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Thrown when no usable git is on `PATH`. */
export class GitNotFoundError extends Error {
  constructor() {
    super('git was not found on PATH: install git, or add its folder to PATH.');
    this.name = 'GitNotFoundError';
  }
}

export interface ResolveGitOptions {
  /** The `PATH` to search. Defaults to the one of this process. */
  pathEnv?: string;
  /** Defaults to the platform of this process. */
  platform?: NodeJS.Platform;
  /** The checkout: no folder in it, or equal to it, is searched. */
  directory?: string;
  /** Whether a path is a file. Defaults to a look at the disk. */
  isFile?: (file: string) => boolean;
}

const onDisk = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

/**
 * The absolute path of the git on `PATH`. A relative `PATH` entry, such as an empty one or `.`,
 * means the current directory, and so does a folder of the checkout: both are skipped, so a
 * planted `git` or `git.exe` is never found.
 */
export function resolveGit(options: ResolveGitOptions = {}): string {
  const platform = options.platform ?? process.platform;
  const windows = platform === 'win32';
  const flavor = windows ? path.win32 : path.posix;
  const pathEnv = options.pathEnv ?? (windows ? windowsPath() : process.env.PATH) ?? '';
  const isFile = options.isFile ?? onDisk;
  const checkout = options.directory === undefined ? undefined : flavor.resolve(options.directory);
  const name = windows ? 'git.exe' : 'git';

  for (const entry of pathEnv.split(flavor.delimiter)) {
    const folder = windows ? entry.replace(/^"(.*)"$/, '$1') : entry;
    if (!flavor.isAbsolute(folder)) continue;
    if (checkout !== undefined && inside(flavor, checkout, folder)) continue;
    const candidate = flavor.join(folder, name);
    if (isFile(candidate)) return candidate;
  }
  throw new GitNotFoundError();
}

/** Windows spells the variable `Path`, and `process.env` is case-insensitive there only. */
function windowsPath(): string | undefined {
  return process.env.PATH ?? process.env.Path;
}

function inside(flavor: typeof path.posix, parent: string, child: string): boolean {
  const fold = (value: string) => (flavor === path.win32 ? value.toLowerCase() : value);
  const relative = flavor.relative(fold(parent), fold(flavor.resolve(child)));
  return relative === '' || (!relative.startsWith('..') && !flavor.isAbsolute(relative));
}

export interface GitExecOptions {
  /** Written to the standard input of git. */
  input?: Buffer;
  env?: NodeJS.ProcessEnv;
  maxBuffer?: number;
  /** For tests: the platform, the `PATH` and the way to start a program. */
  platform?: NodeJS.Platform;
  pathEnv?: string;
  isFile?: (file: string) => boolean;
  execFile?: typeof nodeExecFile;
}

/**
 * Standard output of `git -C <directory> <args>`. Every git call goes through here: git is the
 * one found on `PATH` by absolute path, and it starts outside `directory`, because on Windows a
 * program of the current directory is found before the ones on `PATH`, and the checkout is not
 * trusted. Rejects with git's exit code in `code` when git fails.
 */
export function gitExec(
  directory: string,
  args: string[],
  options: GitExecOptions = {},
): Promise<string> {
  const platform = options.platform ?? process.platform;
  const checkout = (platform === 'win32' ? path.win32 : path.posix).resolve(directory);
  const run = options.execFile ?? nodeExecFile;
  return new Promise((resolve, reject) => {
    let git: string;
    try {
      git = resolveGit({ ...options, platform, directory: checkout });
    } catch (error) {
      reject(error);
      return;
    }
    const execOptions: ExecFileOptions = {
      cwd: os.tmpdir(),
      env: {
        ...(options.env ?? process.env),
        ...(platform === 'win32' ? { NoDefaultCurrentDirectoryInExePath: '1' } : {}),
      },
      ...(options.maxBuffer === undefined ? {} : { maxBuffer: options.maxBuffer }),
    };
    const child = run(git, ['-C', checkout, ...args], execOptions, (error, stdout) => {
      if (error) reject(error);
      else resolve(String(stdout));
    });
    // Git can stop before it has read all of it; its exit code says what went wrong.
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
  });
}
