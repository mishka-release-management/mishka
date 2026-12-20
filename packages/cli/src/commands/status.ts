import { findOpenRelease, releaseStatus, type ReleaseStatus } from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { requireReviewedConfig } from '../reviewed-config.js';
import { warnIgnored } from '../trust.js';

export interface StatusOptions {
  version?: string;
  json?: boolean;
}

type Environment = ReleaseStatus['environments'][number];

function environmentLines({ name, gates }: Environment): string[] {
  if (gates.length === 0) return [`${name}: no gates`];
  const open = gates.filter((gate) => gate.status === 'open');
  if (open.length === 0) {
    const waived = gates.filter((gate) => gate.status === 'waived').length;
    return [`${name}: all gates passed${waived ? ` (${waived} waived)` : ''}`];
  }
  return [
    `${name}: ${open.length} open gate${open.length === 1 ? '' : 's'}`,
    ...open.map(
      ({ id, status, owners, summary }) =>
        `  ✗ ${id}  ${status}  owners: ${owners.join(', ')}${summary ? `  (${summary})` : ''}`,
    ),
  ];
}

function statusLines(status: ReleaseStatus, metaRepo: string): string[] {
  const { version, issue, environment, rev, repos, environments } = status;
  const width = Math.max(0, ...repos.map(({ name }) => name.length));
  return [
    `Release ${version} (${metaRepo}#${issue.number}) — in ${environment}, manifest rev ${rev}`,
    ...repos.map(
      ({ name, sha, status }) => `  ${name.padEnd(width)}  ${sha.slice(0, 7)}  ${status}`,
    ),
    ...environments.flatMap(environmentLines),
  ];
}

export async function status(options: StatusOptions, context: CliContext): Promise<void> {
  const config = await readCentralConfig(context.cwd);
  const metaRepo = await requireMetaRepo(context, 'status');

  const client = await context.github();
  await requireReviewedConfig(context, client, metaRepo, { warnOnly: true });
  const release = await findOpenRelease(
    client,
    metaRepo,
    options.version === undefined ? {} : { version: options.version },
  );
  const { status: report, ignored } = await releaseStatus(client, config, release);
  warnIgnored(context.output, ignored);

  if (options.json) context.output.note(printableJson(report));
  else {
    for (const line of statusLines(report, metaRepo)) context.output.note(printableLine(line));
  }
}

export function registerStatus(program: Command, execute: Execute): void {
  program
    .command('status')
    .description('Show where the open release stands: its SHAs, gates and their owners.')
    .option('--version <version>', 'the release to show, when more than one is open')
    .option('--json', 'print the result as JSON')
    .action((options: StatusOptions) => execute((context) => status(options, context)));
}
