import {
  createGitHubConfigReader,
  createLocalConfigReader,
  findOpenRelease,
  loadConfig,
  refreshRelease,
  type RefreshedRelease,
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

export interface RefreshCommandOptions {
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

const refreshedLines = ({
  version,
  issue,
  rev,
  moved,
  refreshed,
  superseded,
  tags,
}: RefreshedRelease): string[] => [
  moved.length
    ? `Release ${version} is now at manifest rev ${rev}; moved: ${moved.join(', ')}.`
    : `Release ${version} is at manifest rev ${rev}; no source branch has moved.`,
  ...(refreshed.length ? [`Checked again: ${refreshed.join(', ')}`] : []),
  ...superseded.map((repo) => `${repo} moved again; run "mishka refresh" again.`),
  ...tags.map(({ repo, tag, sha }) => `Tagged ${repo} ${sha.slice(0, 7)} as ${tag}`),
  `Release issue: ${issue.url}`,
];

export async function refresh(options: RefreshCommandOptions, context: CliContext): Promise<void> {
  const { cwd, output } = context;
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'refresh');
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

  const again = 'Run "mishka refresh" again to finish.';
  const refreshed = await interruptible(context, again, (signal) =>
    refreshRelease(client, config, release, {
      at: new Date().toISOString(),
      actor,
      cwd,
      signal,
    }),
  );
  warnIgnored(output, refreshed.ignored);
  if (options.json) output.note(printableJson(refreshed));
  else for (const line of refreshedLines(refreshed)) output.note(printableLine(line));
}

export function registerRefresh(program: Command, execute: Execute): void {
  program
    .command('refresh')
    .description('Record the fixes that landed during the open release, and check them.')
    .option('--version <version>', 'the release to refresh, when more than one is open')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((options: RefreshCommandOptions) => execute((context) => refresh(options, context)));
}
