import {
  createGitHubConfigReader,
  createLocalConfigReader,
  findOpenRelease,
  loadConfig,
  promoteRelease,
  type PromotedRelease,
} from '@mishka/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { InterruptedError } from '../errors.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { requireOwner, warnIgnored } from '../trust.js';

export interface PromoteCommandOptions {
  version?: string;
  json?: boolean;
}

const promotedLines = ({ version, from, to, gates, deploy }: PromotedRelease): string[] => [
  `Release ${version} is now in ${to}.`,
  ...(gates.length
    ? gates.map(
        ({ id, status, summary }) =>
          `  ✓ ${from}/${id}  ${status}${summary ? `  (${summary})` : ''}`,
      )
    : [`  ${from} has no gates`]),
  `Deploy checklist: ${deploy.url}`,
];

/** Runs the promotion, passing Ctrl-C on to any hook and saying how to carry on. */
async function interruptible(
  { signals }: CliContext,
  again: string,
  promote: (signal: AbortSignal) => Promise<PromotedRelease>,
): Promise<PromotedRelease> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  signals.on('SIGHUP', stop);
  try {
    return await promote(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new InterruptedError(`Stopped. ${again}`);
    // A GitHub error may have left the promotion partly written.
    if ((error as { exitCode?: number }).exitCode === 2) {
      (error as Error).message += `\n${again}`;
    }
    throw error;
  } finally {
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    signals.off('SIGHUP', stop);
  }
}

export async function promote(
  environment: string,
  options: PromoteCommandOptions,
  context: CliContext,
): Promise<void> {
  const { cwd, output } = context;
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'promote');
  const client = await context.github();
  const actor = await requireOwner(client, central);
  const release = await findOpenRelease(
    client,
    metaRepo,
    options.version === undefined ? {} : { version: options.version },
  );

  // `mishka.yml` as it is here, and each repo's own file from its source branch.
  const local = createLocalConfigReader({ dir: cwd });
  const remote = createGitHubConfigReader(client, { repo: metaRepo });
  const { config, warnings } = await loadConfig({
    readCentral: () => local.readCentral(),
    readRepoFile: (repo, ref) => remote.readRepoFile(repo, ref),
  });
  for (const { message } of warnings) output.fail(printableLine(`Warning: ${message}`));

  const again = `Run "mishka promote ${environment}" again to finish.`;
  const promoted = await interruptible(context, again, (signal) =>
    promoteRelease(client, config, release, {
      to: environment,
      at: new Date().toISOString(),
      actor,
      cwd,
      signal,
    }),
  );
  warnIgnored(output, promoted.ignored);
  if (options.json) output.note(printableJson(promoted));
  else for (const line of promotedLines(promoted)) output.note(printableLine(line));
}

export function registerPromote(program: Command, execute: Execute): void {
  program
    .command('promote')
    .description('Move the open release to its next environment, once every gate has passed.')
    .argument('<environment>', 'the environment after the one the release is in')
    .option('--version <version>', 'the release to promote, when more than one is open')
    .option('--json', 'print the result as JSON')
    .action((environment: string, options: PromoteCommandOptions) =>
      execute((context) => promote(environment, options, context)),
    );
}
