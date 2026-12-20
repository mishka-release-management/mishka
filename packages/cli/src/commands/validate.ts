import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ConfigError,
  createLocalConfigReader,
  validateSetup,
  type ValidationResult,
} from '@mishka-release/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { ValidationError } from '../errors.js';
import type { Output } from '../output.js';
import type { Execute } from '../program.js';

const FILE = 'mishka.yml';

export interface ValidateOptions {
  json?: boolean;
}

function missingFile(path: string): ValidationResult {
  const message = 'File not found. Run "mishka init" to create it';
  return {
    ok: false,
    warnings: [],
    results: [],
    configErrors: [new ConfigError(path, [{ path: '', message }])],
  };
}

/** One line per problem that belongs to no repo, then one per repo problem. */
function problemLines({ configErrors, results }: ValidationResult): string[] {
  return [
    ...configErrors.flatMap(({ file, issues }) =>
      issues.map((issue) => new ConfigError(file, [issue]).message),
    ),
    ...results.flatMap(({ repo, problems }) => problems.map((problem) => `${repo}: ${problem}`)),
  ];
}

function printLines(output: Output, result: ValidationResult): void {
  for (const { message } of result.warnings) output.fail(`Warning: ${message}`);
  if (result.ok) for (const { repo } of result.results) output.ok(`${repo}: OK`);
  else for (const line of problemLines(result)) output.fail(`✗ ${line}`);
}

function printJson(output: Output, result: ValidationResult): void {
  const configErrors = result.configErrors.map(({ file, issues }) => ({ file, issues }));
  output.note(JSON.stringify({ ...result, configErrors }, null, 2));
}

export async function validate(options: ValidateOptions, context: CliContext): Promise<void> {
  const path = join(context.cwd, FILE);
  const result = existsSync(path)
    ? await validateSetup(() => context.github(), createLocalConfigReader({ dir: context.cwd }))
    : missingFile(path);

  (options.json ? printJson : printLines)(context.output, result);

  if (!result.ok) {
    const count = problemLines(result).length;
    throw new ValidationError(`mishka validate found ${count} problem${count === 1 ? '' : 's'}.`);
  }
}

export function registerValidate(program: Command, execute: Execute): void {
  program
    .command('validate')
    .description('Check mishka.yml, and that every repository and release branch exists.')
    .option('--json', 'print the result as JSON')
    .action((options: ValidateOptions) => execute((context) => validate(options, context)));
}
