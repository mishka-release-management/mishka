import { cancelRelease, findOpenRelease, type CancelledRelease } from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { UsageError } from '../errors.js';
import { interruptible } from '../interrupt.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { allowUnreviewedConfig, requireReviewedConfig } from '../reviewed-config.js';
import { requireOwner, warnIgnored } from '../trust.js';

export interface CancelCommandOptions {
  reason?: string;
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

const cancelledLines = ({ version, reason, issue }: CancelledRelease): string[] => [
  `Release ${version} is cancelled: ${issue.url}`,
  `Reason: ${reason}`,
];

export async function cancel(options: CancelCommandOptions, context: CliContext): Promise<void> {
  const { reason, version } = options;
  if (!reason?.trim()) {
    throw new UsageError('Give the reason for cancelling with --reason "<text>".');
  }
  const { output } = context;
  const config = await readCentralConfig(context.cwd);
  const metaRepo = await requireMetaRepo(context, 'cancel');
  const github = await context.github();
  const actor = await requireOwner(github, config);
  const client = await requireReviewedConfig(context, github, metaRepo, options);
  const release = await findOpenRelease(client, metaRepo, version === undefined ? {} : { version });

  const again = 'Run "mishka cancel" again to finish.';
  const cancelled = await interruptible(context, again, (signal) =>
    cancelRelease(client, config, release, {
      reason,
      at: new Date().toISOString(),
      actor,
      signal,
    }),
  );
  warnIgnored(output, cancelled.ignored);
  if (options.json) output.note(printableJson(cancelled));
  else for (const line of cancelledLines(cancelled)) output.note(printableLine(line));
}

export function registerCancel(program: Command, execute: Execute): void {
  program
    .command('cancel')
    .description('Cancel the open release, without tagging it, and record why.')
    .option('--reason <text>', 'why the release is cancelled (required)')
    .option('--version <version>', 'the release to cancel, when more than one is open')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((options: CancelCommandOptions) => execute((context) => cancel(options, context)));
}
