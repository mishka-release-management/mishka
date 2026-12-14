import { findOpenRelease, waiveGate } from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { UsageError } from '../errors.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { allowUnreviewedConfig, requireReviewedConfig } from '../reviewed-config.js';
import { requireOwner, warnIgnored } from '../trust.js';

export interface WaiveCommandOptions {
  reason?: string;
  env?: string;
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

export async function waive(
  gate: string,
  options: WaiveCommandOptions,
  context: CliContext,
): Promise<void> {
  const { reason, env: environment, version } = options;
  if (!reason?.trim()) {
    throw new UsageError('Give the reason for the waiver with --reason "<text>".');
  }
  const config = await readCentralConfig(context.cwd);
  const metaRepo = await requireMetaRepo(context, 'waive');
  const github = await context.github();
  const actor = await requireOwner(github, config);
  const client = await requireReviewedConfig(context, github, metaRepo, options);
  const release = await findOpenRelease(client, metaRepo, version === undefined ? {} : { version });

  const waived = await waiveGate(client, config, release, {
    gate,
    reason,
    ...(environment !== undefined && { environment }),
    at: new Date().toISOString(),
    actor,
  });
  warnIgnored(context.output, waived.ignored);
  if (options.json) context.output.note(printableJson(waived));
  else {
    context.output.note(
      printableLine(
        `Waived ${waived.environment}/${waived.gate} for release ${waived.version}: ` +
          waived.issue.url,
      ),
    );
  }
}

export function registerWaive(program: Command, execute: Execute): void {
  program
    .command('waive')
    .description('Waive a gate, as a release owner, and record why.')
    .argument('<gate>', "the gate's id")
    .option('--reason <text>', 'why the release can go on without this gate (required)')
    .option('--env <environment>', "the gate's environment; default: the release's current one")
    .option('--version <version>', 'the release, when more than one is open')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((gate: string, options: WaiveCommandOptions) =>
      execute((context) => waive(gate, options, context)),
    );
}
