/**
 * Runs a command hook in the caller's environment and turns whatever happens into one outcome:
 * a hook that hangs, crashes or prints garbage is a `fail`, never an exception.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { escapeText, literal } from '../render/inline.js';
import { AuditEventV1, type AuditEvent } from '../state/events.js';
import { redact } from './redact.js';
import { HookInputV1, HookResultV1, type HookInput, type HookResult } from './contract.js';

const DEFAULT_TIMEOUT_S = 120;
const KILL_GRACE_MS = 2_000;
/** How long output may take to close once the shell has exited. */
const DRAIN_MS = 1_000;
const OUTPUT_CAP_BYTES = 1024 * 1024;
/** The longest delay `setTimeout` takes; a longer one would fire at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export interface HookCommand {
  /** A shell command line, such as `./scripts/check-flags.sh --strict`. */
  run: string;
  label: string;
  /** Seconds. Defaults to 120. */
  timeout?: number | undefined;
}

export interface RunHookOptions {
  /** Defaults to `process.cwd()`. */
  cwd?: string;
  /** Added to `baseEnv`. */
  env?: NodeJS.ProcessEnv;
  /**
   * What the hook's environment starts from. Defaults to `process.env`, all of it: pass this
   * wherever the process holds secrets that a hook must not see.
   */
  baseEnv?: NodeJS.ProcessEnv;
  /**
   * Sent to the hook instead of `input` serialised, byte for byte as UTF-8. The caller has
   * checked that it holds `input`.
   */
  inputText?: string | undefined;
  /** Aborting stops the hook's process group, and the outcome is `fail` with "stopped". */
  signal?: AbortSignal | undefined;
}

export interface HookOutcome extends HookResult {
  label: string;
  durationMs: number;
  /** Present when the runner decided the hook failed, or the hook wrote to stderr. */
  stderr?: string;
  /** Set when stdout or stderr went past the cap and the rest was dropped. */
  truncated?: true;
  /** Set when the hook gave no valid result, so `status` and `summary` are the runner's. */
  noResult?: true;
}

interface Output {
  text: string;
  truncated: boolean;
}

/** Keeps the first `OUTPUT_CAP_BYTES`, and reads on so the hook never blocks on a full pipe. */
function capture(stream: Readable): () => Output {
  const chunks: Buffer[] = [];
  let size = 0;
  let truncated = false;
  stream.on('data', (chunk: Buffer) => {
    const kept = chunk.subarray(0, OUTPUT_CAP_BYTES - size);
    if (kept.length < chunk.length) truncated = true;
    if (kept.length > 0) chunks.push(kept);
    size += kept.length;
  });
  return () => ({ text: Buffer.concat(chunks).toString('utf8'), truncated });
}

/**
 * Signals the hook's whole process group, so what the shell started stops too. False when the
 * group is gone. Windows has no process groups and is not handled: the MVP runs on Linux and
 * macOS.
 */
function signalGroup({ pid }: ChildProcess, signal: NodeJS.Signals | 0): boolean {
  if (pid === undefined) return false;
  try {
    return process.kill(-pid, signal);
  } catch {
    return false;
  }
}

interface Execution {
  code: number | null;
  signal: NodeJS.Signals | null;
  /** Why the shell could not be started. */
  error?: Error;
  timedOut: boolean;
  /** The caller aborted the run. */
  stopped: boolean;
  stdout: Output;
  stderr: Output;
}

async function execute(
  command: string,
  options: {
    cwd: string;
    env: NodeJS.ProcessEnv;
    stdin: string;
    timeoutMs: number;
    abort: AbortSignal | undefined;
  },
): Promise<Execution> {
  const { cwd, env, stdin, timeoutMs, abort } = options;
  if (abort?.aborted) {
    const none = { text: '', truncated: false };
    return { code: null, signal: null, timedOut: false, stopped: true, stdout: none, stderr: none };
  }
  // `detached` makes the shell lead its own process group.
  const child = spawn(command, { shell: true, detached: true, cwd, env });
  const stdout = capture(child.stdout);
  const stderr = capture(child.stderr);
  // A hook need not read its input: the broken pipe that follows is not a failure.
  child.stdin.on('error', () => {});
  child.stdin.end(stdin);

  let killAt: number | undefined;
  let forceKill: NodeJS.Timeout | undefined;
  let timedOut = false;
  /** Asks the group to stop, and insists after the grace. Only the first call counts. */
  const stop = () => {
    if (killAt !== undefined) return;
    killAt = Date.now() + KILL_GRACE_MS;
    signalGroup(child, 'SIGTERM');
    forceKill = setTimeout(() => signalGroup(child, 'SIGKILL'), KILL_GRACE_MS);
  };
  const timer = setTimeout(() => {
    timedOut = killAt === undefined;
    stop();
  }, timeoutMs);
  abort?.addEventListener('abort', stop);

  let drain: NodeJS.Timeout | undefined;
  child.on('exit', () => {
    // The timeout is for the hook, not for what it leaves running behind it.
    clearTimeout(timer);
    // A background process can hold the pipes open for good; stop waiting and keep what was read.
    drain = setTimeout(() => {
      child.stdout.destroy();
      child.stderr.destroy();
    }, DRAIN_MS);
  });

  // "close", not "exit": the result is complete only once the output has been read to its end.
  const end = await new Promise<Pick<Execution, 'code' | 'signal' | 'error'>>((resolve) => {
    child.on('error', (error) => resolve({ code: null, signal: null, error }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer);
  clearTimeout(drain);
  abort?.removeEventListener('abort', stop);

  if (killAt !== undefined) {
    // The shell can be gone while something it started is still cleaning up, or ignoring us.
    while (signalGroup(child, 0) && Date.now() < killAt) await sleep(50);
    signalGroup(child, 'SIGKILL');
    clearTimeout(forceKill);
  }

  const stopped = abort?.aborted ?? false;
  return { ...end, timedOut, stopped, stdout: stdout(), stderr: stderr() };
}

type Verdict = { result: HookResult } | { failure: string; details?: string };

function judge(execution: Execution, timeoutSeconds: number): Verdict {
  const { code, signal, error, timedOut, stopped, stdout } = execution;
  if (stopped) return { failure: 'stopped' };
  if (error) return { failure: 'could not start', details: error.message };
  if (timedOut) return { failure: `timed out after ${timeoutSeconds}s` };
  if (signal) return { failure: `killed by ${signal}` };
  if (code !== 0) return { failure: `exited with code ${code}` };

  const invalid = (details: string): Verdict => ({ failure: 'invalid hook output', details });
  // What was kept may parse while what was dropped would not have.
  if (stdout.truncated) return invalid('stdout went past the 1 MiB cap and was truncated');
  let json: unknown;
  try {
    json = JSON.parse(stdout.text.trim());
  } catch (parseError) {
    return invalid((parseError as Error).message);
  }
  const parsed = HookResultV1.safeParse(json);
  return parsed.success ? { result: parsed.data } : invalid(z.prettifyError(parsed.error));
}

/**
 * Runs `hook.run` through the shell, with `input` on stdin and in the file named by
 * `MISHKA_HOOK_INPUT`.
 *
 * @throws ZodError when `input` breaks the contract, which is a bug in the caller.
 */
export async function runHook(
  hook: HookCommand,
  input: HookInput,
  options: RunHookOptions = {},
): Promise<HookOutcome> {
  const parsed = HookInputV1.parse(input);
  const stdin = options.inputText ?? JSON.stringify(parsed);
  const timeoutSeconds = hook.timeout ?? DEFAULT_TIMEOUT_S;
  const directory = await mkdtemp(join(tmpdir(), 'mishka-hook-'));
  try {
    const file = join(directory, 'input.json');
    await writeFile(file, stdin);

    const started = performance.now();
    const execution = await execute(hook.run, {
      cwd: options.cwd ?? process.cwd(),
      env: { ...(options.baseEnv ?? process.env), ...options.env, MISHKA_HOOK_INPUT: file },
      stdin,
      timeoutMs: Math.min(timeoutSeconds * 1000, MAX_TIMER_MS),
      abort: options.signal,
    });
    const durationMs = Math.round(performance.now() - started);

    const verdict = judge(execution, timeoutSeconds);
    const result: HookResult =
      'result' in verdict
        ? verdict.result
        : {
            status: 'fail',
            summary: verdict.failure,
            ...(verdict.details !== undefined && { details: verdict.details }),
          };
    const { stdout, stderr } = execution;
    const errorText = stderr.truncated ? `${stderr.text}\n[truncated]` : stderr.text;
    return {
      ...result,
      label: hook.label,
      durationMs,
      ...((!('result' in verdict) || errorText !== '') && { stderr: errorText }),
      ...((stdout.truncated || stderr.truncated) && { truncated: true as const }),
      ...(!('result' in verdict) && { noResult: true as const }),
    };
  } finally {
    // A temp directory that will not go away must not replace the hook's outcome.
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/** The end of a long stderr, which is where a failure usually says why. */
const MAX_STDERR = 15_000;

/** A code block that nothing inside it can close. */
function fenced(text: string): string {
  const runs = text.match(/`{3,}/g) ?? [];
  const fence = '`'.repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}\n${text}\n${fence}`;
}

/** What the hook had to say, and for a run that gave no result, what it wrote to stderr. */
function eventDetails({ details, stderr, noResult }: HookOutcome): string | undefined {
  const parts = [redact(details ?? '').trim()];
  const errors = noResult ? redact(stderr ?? '').trim() : '';
  if (errors) {
    const tail = errors.length > MAX_STDERR ? `(cut) …${errors.slice(-MAX_STDERR)}` : errors;
    parts.push(`stderr:\n\n${fenced(tail)}`);
  }
  return parts.filter(Boolean).join('\n\n') || undefined;
}

/** The audit event that records `outcome`. */
export function hookEvent(
  outcome: HookOutcome,
  context: { repo: string; at: string; actor?: string | undefined },
): AuditEvent {
  const details = eventDetails(outcome);
  return AuditEventV1.parse({
    v: 1,
    type: 'precheck.result',
    repo: context.repo,
    check: outcome.label,
    status: outcome.status,
    summary: literal(redact(outcome.summary)),
    ...(details !== undefined && { details }),
    at: context.at,
    ...(context.actor !== undefined && { actor: context.actor }),
  });
}

const LINE_OUTCOME = { pass: 'passed', warn: 'warning', fail: 'failed' };

/** One markdown list line. A `manual` result is an unticked checkbox for a person to resolve. */
export function hookChecklistLine({ status, label, summary }: HookOutcome): string {
  const flat = (value: string) => escapeText(value.replace(/\s+/g, ' ').trim());
  const name = `**${flat(label)}**`;
  return status === 'manual'
    ? `- [ ] ${name}: ${flat(summary)}`
    : `- ${name}: ${LINE_OUTCOME[status]}: ${flat(summary)}`;
}
