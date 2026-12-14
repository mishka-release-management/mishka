/**
 * Where hooks run in App mode: a copy of the meta repo at the commit its `mishka.yml` was read
 * from, with an environment that holds none of the App's secrets.
 *
 * This keeps the secrets out of a hook's environment and output by accident. It is no sandbox: a
 * hook runs as the App's own user, so whoever can change a meta repo's default branch is trusted
 * with the server. So hooks are off unless `MISHKA_APP_HOOKS=on`.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import {
  downloadTarball,
  redact,
  runHook,
  type GitHubClient,
  type HookOutcome,
  type Logger,
} from '@mishka-release/core';
import { checkTar } from './tar.js';

const MEBIBYTE = 1024 * 1024;
/** How many tarballs are kept in memory, so that a commit is downloaded once. */
const KEPT_TARBALLS = 5;
/** What a hook gets of the App's own environment. */
const PASSED_ON = ['PATH', 'HOME', 'LANG', 'TZ'];
/** The operator's own variables for hooks, which reach them without this prefix. */
const HOOK_ENV_PREFIX = 'MISHKA_HOOK_ENV_';
/** A shorter value would blank out ordinary words wherever they appear. */
const MIN_SECRET_LENGTH = 8;

export interface SnapshotLimits {
  /** The download. */
  compressedBytes: number;
  /** The archive once unpacked, its headers included. */
  unpackedBytes: number;
  entries: number;
}

const LIMITS: SnapshotLimits = {
  compressedBytes: 25 * MEBIBYTE,
  unpackedBytes: 100 * MEBIBYTE,
  entries: 10_000,
};

export interface HookWorkspace {
  /**
   * Core's `runHook`, run in the snapshot, which is fetched on the first call. Its `cwd` and
   * environment options are not the caller's to set.
   */
  runHook: typeof runHook;
  /** Removes the snapshot. */
  close(): Promise<void>;
}

export interface HookWorkspaces {
  /** For one run of one release, with `mishka.yml` read from `metaRepo` at `sha`. */
  open(client: GitHubClient, metaRepo: string, sha: string): HookWorkspace;
}

export interface HookWorkspacesOptions {
  /** The App's environment. */
  env: NodeJS.ProcessEnv;
  logger: Logger;
  /** Replaces the limits, for tests. */
  limits?: Partial<SnapshotLimits>;
}

function enabled(env: NodeJS.ProcessEnv): boolean {
  const value = env['MISHKA_APP_HOOKS']?.trim().toLowerCase() ?? '';
  // A misspelled value is said at startup, not left to be found out.
  if (!['', 'on', 'off'].includes(value)) throw new Error('MISHKA_APP_HOOKS is not "on" or "off".');
  return value === 'on';
}

/** The whole environment of a hook, but for `MISHKA_HOOK_INPUT`, which core sets. */
function hookEnvironment(env: NodeJS.ProcessEnv, logger: Logger): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {};
  for (const name of PASSED_ON) {
    if (env[name] !== undefined) result[name] = env[name];
  }
  for (const [name, value] of Object.entries(env)) {
    if (!name.startsWith(HOOK_ENV_PREFIX)) continue;
    const short = name.slice(HOOK_ENV_PREFIX.length);
    if (!short || PASSED_ON.includes(short) || short.startsWith('MISHKA_')) {
      logger.warn(`${name} is ignored: it may not replace PATH, HOME, LANG, TZ or MISHKA_*`);
      continue;
    }
    result[short] = value;
  }
  return result;
}

/** What a hook said, without the values it was given or anything shaped like a credential. */
function scrubber(env: NodeJS.ProcessEnv): (outcome: HookOutcome) => HookOutcome {
  const secrets = Object.entries(env)
    .filter(([name]) => name.startsWith(HOOK_ENV_PREFIX) || name === 'MISHKA_WEBHOOK_SECRET')
    .map(([, value]) => value ?? '')
    .filter((value) => value.length >= MIN_SECRET_LENGTH)
    // Longest first, so that one that contains another is removed whole.
    .sort((a, b) => b.length - a.length);
  const scrub = (text: string) =>
    redact(secrets.reduce((result, secret) => result.replaceAll(secret, '[REDACTED]'), text));
  return ({ summary, details, stderr, links, ...outcome }) => ({
    ...outcome,
    summary: scrub(summary),
    ...(details !== undefined && { details: scrub(details) }),
    ...(stderr !== undefined && { stderr: scrub(stderr) }),
    // A link with a secret in it is dropped, as what is left of it leads nowhere.
    ...(links && { links: links.filter((link) => scrub(link) === link) }),
  });
}

/** Unpacks an archive that `checkTar` passed into `directory`, without its top folder. */
async function untar(
  tar: Buffer,
  directory: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal | undefined,
): Promise<void> {
  const flags = ['-x', '-f', '-', '-C', directory, '--strip-components=1', '--no-same-owner'];
  // `PATH` alone: GNU tar takes options from its environment.
  const child = spawn('tar', flags, {
    env: { PATH: env['PATH'] },
    stdio: ['pipe', 'ignore', 'pipe'],
    ...(signal && { signal }),
  });
  let errors = '';
  child.stderr.on('data', (chunk: Buffer) => (errors = (errors + chunk.toString()).slice(0, 300)));
  // A tar that stops early breaks the pipe; its exit code says why.
  child.stdin.on('error', () => {});
  child.stdin.end(tar);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', (error: NodeJS.ErrnoException) =>
      reject(
        error.code === 'ENOENT'
          ? new Error('Hooks need the "tar" program, which was not found.')
          : error,
      ),
    );
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`tar could not unpack the snapshot: ${errors}`);
}

export function createHookWorkspaces({
  env,
  logger,
  limits,
}: HookWorkspacesOptions): HookWorkspaces {
  const on = enabled(env);
  const { compressedBytes, unpackedBytes, entries } = { ...LIMITS, ...limits };
  const hookEnv = on ? hookEnvironment(env, logger) : {};
  const scrub = scrubber(env);
  /** `repo@sha` to its tarball, least recently used first. A commit never changes. */
  const tarballs = new Map<string, Buffer>();

  async function tarball(
    client: GitHubClient,
    repo: string,
    sha: string,
    signal: AbortSignal | undefined,
  ): Promise<Buffer> {
    const key = `${repo.toLowerCase()}@${sha}`;
    const found =
      tarballs.get(key) ??
      (await downloadTarball(client, { repo, ref: sha, maxBytes: compressedBytes, signal }));
    tarballs.delete(key);
    tarballs.set(key, found);
    if (tarballs.size > KEPT_TARBALLS) tarballs.delete(tarballs.keys().next().value!);
    return found;
  }

  return {
    open(client, metaRepo, sha) {
      let directory: string | undefined;
      let unpacked: Promise<void> | undefined;

      // Unpacked afresh for every run, into a folder only this user can enter: what one run's
      // hooks write is gone before the next, and nothing already on the disk is ever run.
      async function unpack(signal: AbortSignal | undefined): Promise<void> {
        const compressed = await tarball(client, metaRepo, sha, signal);
        const tar = await promisify(gunzip)(compressed, { maxOutputLength: unpackedBytes });
        checkTar(tar, entries);
        signal?.throwIfAborted();
        directory = await mkdtemp(join(tmpdir(), 'mishka-hooks-'));
        await untar(tar, directory, env, signal);
      }

      return {
        async runHook(hook, input, options = {}) {
          if (!on) {
            const summary = `Run "${hook.label}" locally: the App does not run hooks here`;
            return { status: 'manual', summary, label: hook.label, durationMs: 0 };
          }
          const { signal } = options;
          await (unpacked ??= unpack(signal));
          const outcome = await runHook(hook, input, {
            cwd: directory!,
            baseEnv: hookEnv,
            signal,
          });
          return scrub(outcome);
        },
        async close() {
          await unpacked?.catch(() => {});
          if (!directory) return;
          // A folder that will not go away must not fail a run that has already written.
          await rm(directory, { recursive: true, force: true }).catch(() =>
            logger.warn(`Could not remove a hook snapshot of ${metaRepo}`),
          );
        },
      };
    },
  };
}
