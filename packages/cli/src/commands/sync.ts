import {
  createGitHubConfigReader,
  createLocalConfigReader,
  findOpenRelease,
  loadConfig,
  syncDeploys,
  type SyncedDeploys,
} from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { allowUnreviewedConfig, requireReviewedConfig } from '../reviewed-config.js';
import { requireOwner, warnIgnored } from '../trust.js';

export interface SyncCommandOptions {
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

const syncedLines = ({ version, runs, deploy }: SyncedDeploys): string[] => [
  ...(runs.length
    ? runs.map(
        ({ repo, environment, sha, runId, conclusion, mismatch, runUrl }) =>
          `${conclusion === 'success' && !mismatch ? '✓' : '✗'} ${environment}/${repo}  ${sha.slice(0, 7)}  run ${runId} ` +
          `${conclusion}${mismatch ? '  not the manifest SHA' : ''}  ${runUrl}`,
      )
    : [`No new deploy runs for release ${version}.`]),
  `Deploy checklist: ${deploy.url}`,
];

export async function sync(options: SyncCommandOptions, context: CliContext): Promise<void> {
  const { cwd, output } = context;
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'sync');
  const github = await context.github();
  const actor = await requireOwner(github, central);
  const client = await requireReviewedConfig(context, github, metaRepo, options);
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

  let synced: SyncedDeploys;
  try {
    synced = await syncDeploys(client, config, release, { at: new Date().toISOString(), actor });
  } catch (error) {
    // A GitHub error may have left the sync partly written.
    if ((error as { exitCode?: number }).exitCode === 2) {
      (error as Error).message += '\nRun "mishka sync" again to finish.';
    }
    throw error;
  }
  warnIgnored(output, synced.ignored);
  // Environment names come from GitHub.
  for (const warning of synced.warnings) output.fail(printableLine(`Warning: ${warning}`));
  if (options.json) output.note(printableJson(synced));
  else for (const line of syncedLines(synced)) output.note(printableLine(line));
}

export function registerSync(program: Command, execute: Execute): void {
  program
    .command('sync')
    .description("Record the open release's deploy runs and tick its Deploy checklist.")
    .option('--version <version>', 'the release to sync, when more than one is open')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((options: SyncCommandOptions) => execute((context) => sync(options, context)));
}
