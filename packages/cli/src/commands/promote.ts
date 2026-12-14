import {
  createGitHubConfigReader,
  createLocalConfigReader,
  findOpenRelease,
  loadConfig,
  promoteRelease,
  type PromotedRelease,
} from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { interruptible } from '../interrupt.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { allowUnreviewedConfig, requireReviewedConfig } from '../reviewed-config.js';
import { requireOwner, warnIgnored } from '../trust.js';

export interface PromoteCommandOptions {
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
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

export async function promote(
  environment: string,
  options: PromoteCommandOptions,
  context: CliContext,
): Promise<void> {
  const { cwd, output } = context;
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'promote');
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
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((environment: string, options: PromoteCommandOptions) =>
      execute((context) => promote(environment, options, context)),
    );
}
