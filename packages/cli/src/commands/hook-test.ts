import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createLocalConfigReader,
  parseCentralConfig,
  parseHookInput,
  parseRepoConfig,
  runHook,
  sampleHookInput,
  type HookCommand,
  type HookInput,
  type HookOutcome,
} from '@mishka/core';
import { Option, type Command } from 'commander';
import type { CliContext } from '../context.js';
import { InterruptedError, UsageError, ValidationError } from '../errors.js';
import type { Output } from '../output.js';
import type { Execute } from '../program.js';

export interface HookTestOptions {
  input?: string;
  environment?: string;
  json?: boolean;
}

interface FoundHook {
  /** The gate's `id`, or else its label in kebab case. */
  name: string;
  file: '.mishka.yml' | 'mishka.yml';
  stage: HookInput['stage'];
  hook: HookCommand;
}

const kebab = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');

/** Every command hook in the config files of `dir`, whichever of the two exist. */
async function findHooks(dir: string): Promise<FoundHook[]> {
  const reader = createLocalConfigReader({ dir, repoDirs: { here: dir } });
  const hooks: FoundHook[] = [];

  const own = await reader.readRepoFile('here', 'HEAD');
  for (const hook of own ? (parseRepoConfig(own.text, own.file).prechecks ?? []) : []) {
    hooks.push({ name: kebab(hook.label), file: '.mishka.yml', stage: 'precheck', hook });
  }

  if (existsSync(join(dir, 'mishka.yml'))) {
    const { text, file } = await reader.readCentral();
    // The same gate is often listed under several environments: that is one hook.
    const gates = new Map<string, FoundHook>();
    for (const { gates: listed = [] } of parseCentralConfig(text, file).environments) {
      for (const gate of listed) {
        if (gate.type !== 'command') continue;
        const name = gate.id ?? kebab(gate.label);
        const key = JSON.stringify([name, gate.run, gate.label, gate.timeout]);
        gates.set(key, { name, file: 'mishka.yml', stage: 'gate', hook: gate });
      }
    }
    hooks.push(...gates.values());
  }
  return hooks;
}

async function findHook(dir: string, name: string): Promise<FoundHook> {
  const hooks = await findHooks(dir);
  const [match, ...others] = hooks.filter((hook) => hook.name === name);
  if (match && others.length === 0) return match;

  const problem = match ? `More than one hook is named "${name}".` : `No hook named "${name}".`;
  const list = hooks.map((hook) => `\n  ${hook.name} (${hook.file})`).join('');
  throw new UsageError(
    list
      ? `${problem} Hooks found:${list}`
      : `${problem} There are no command hooks in .mishka.yml or mishka.yml here.`,
  );
}

/** A recorded input, with the file's text to send as it is. */
async function readInput(path: string): Promise<{ input: HookInput; text: string }> {
  const bytes = await readFile(path);
  try {
    // Fatal, and keeping any BOM: the text must encode back to the file's own bytes.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return { input: parseHookInput(JSON.parse(text)), text };
  } catch (error) {
    throw new UsageError(`${path} is not a valid hook input:\n${(error as Error).message}`);
  }
}

function resultLine(outcome: HookOutcome): string {
  const { status, summary, details } = outcome;
  if (!outcome.noResult) return `Result: ${status} — ${summary} (✓ matches the hook-result schema)`;
  const reason = details === undefined ? summary : `${summary}: ${details}`;
  return `Result: ✗ ${reason} (does not match the hook-result schema)`;
}

function printLines(output: Output, input: HookInput, outcome: HookOutcome): void {
  output.note(`Input:\n${JSON.stringify(input, null, 2)}`);
  if (outcome.noResult) output.fail(resultLine(outcome));
  else {
    output.note(resultLine(outcome));
    if (outcome.details !== undefined) output.note(`details:\n${outcome.details}`);
    for (const link of outcome.links ?? []) output.note(`link: ${link}`);
  }
  if (outcome.stderr) output.note(`stderr:\n${outcome.stderr.trimEnd()}`);
  output.note(`Took ${(outcome.durationMs / 1000).toFixed(1)}s`);
}

export async function hookTest(
  name: string,
  options: HookTestOptions,
  context: CliContext,
): Promise<void> {
  const { cwd, output, signals } = context;
  const { hook, stage } = await findHook(cwd, name);
  const recorded =
    options.input === undefined ? undefined : await readInput(resolve(cwd, options.input));
  const input =
    recorded?.input ?? (await sampleHookInput({ cwd, stage, environment: options.environment }));

  // The hook leads its own process group, so Ctrl-C or a closed terminal reaches only Mishka,
  // which passes it on.
  const controller = new AbortController();
  const stop = () => controller.abort();
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  signals.on('SIGHUP', stop);
  let outcome: HookOutcome;
  try {
    outcome = await runHook(hook, input, {
      cwd,
      inputText: recorded?.text,
      signal: controller.signal,
    });
  } finally {
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    signals.off('SIGHUP', stop);
  }

  const valid = !outcome.noResult;
  if (options.json) output.note(JSON.stringify({ input, outcome, valid }, null, 2));
  else printLines(output, input, outcome);

  if (controller.signal.aborted) throw new InterruptedError('Stopped.');
  if (!valid) throw new ValidationError(`Hook "${name}" did not give a valid result.`);
}

export function registerHookTest(program: Command, execute: Execute): void {
  program
    .command('hook')
    .description('Work with command hooks.')
    .command('test')
    .description('Run a hook locally and check its output against the hook contract.')
    .argument('<name>', "the gate's id, or the hook's label in kebab case")
    .option('--input <file>', 'send this file as the hook input instead of a sample')
    .addOption(
      new Option('--environment <name>', 'environment named in the sample input').conflicts(
        'input',
      ),
    )
    .option('--json', 'print the input and the outcome as JSON')
    .action((name: string, options: HookTestOptions) =>
      execute((context) => hookTest(name, options, context)),
    );
}
