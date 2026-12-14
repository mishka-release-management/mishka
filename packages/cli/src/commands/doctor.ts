import {
  checkPermissions,
  createLocalConfigReader,
  parseCentralConfig,
  type PermissionCheck,
  type PermissionReport,
  type TokenIdentity,
} from '@mishka/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { UsageError, ValidationError } from '../errors.js';
import type { Output } from '../output.js';
import type { Execute } from '../program.js';

const NO_META_REPO =
  'Cannot tell which repository is the meta repo: run "mishka doctor" at the root of the ' +
  'meta repo, with a GitHub "origin" remote.';

function printCheck(output: Output, repo: string, check: PermissionCheck): void {
  const { permission, status, httpStatus } = check;
  if (status === 'ok') output.ok(`${permission}: OK`);
  else if (status === 'missing') output.fail(`✗ ${permission}: MISSING for ${repo}`);
  else output.fail(`✗ ${permission}: unknown for ${repo} (GitHub answered ${httpStatus})`);
}

function describeToken({ login, scopes }: TokenIdentity): string {
  const owner = login ? `belongs to @${login}` : 'belongs to no user';
  if (!scopes) return `Token: ${owner}; fine-grained or other token without scopes`;
  return `Token: ${owner}; classic or OAuth token with scopes: ${scopes.join(', ') || 'none'}`;
}

function print(output: Output, { repos, token }: PermissionReport): void {
  for (const { repo, reachable, checks } of repos) {
    output.note(repo);
    if (!reachable) output.fail(`✗ ${repo} is unreachable: not found or not accessible`);
    for (const check of checks) printCheck(output, repo, check);
  }
  output.note(describeToken(token));
}

export interface DoctorOptions {
  json?: boolean;
}

export async function doctor(options: DoctorOptions, context: CliContext): Promise<void> {
  // Read before connecting, so that a bad file is reported without a token.
  const { text, file } = await createLocalConfigReader({ dir: context.cwd }).readCentral();
  const config = parseCentralConfig(text, file);
  const metaRepo = await context.originRepo(context.cwd);
  if (!metaRepo) throw new UsageError(NO_META_REPO);

  const report = await checkPermissions(await context.github(), config, { metaRepo });
  if (options.json) context.output.note(JSON.stringify(report, null, 2));
  else print(context.output, report);
  if (!report.ok) throw new ValidationError('mishka doctor found problems.');
}

export function registerDoctor(program: Command, execute: Execute): void {
  program
    .command('doctor')
    .description('Check the token has every permission Mishka needs on every listed repository.')
    .option('--json', 'print the result as JSON')
    .action((options: DoctorOptions) => execute((context) => doctor(options, context)));
}
