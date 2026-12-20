import {
  closeRelease,
  createGitHubConfigReader,
  createLocalConfigReader,
  findOpenRelease,
  loadConfig,
  type ClosedRelease,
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

export interface CloseCommandOptions {
  version?: string;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

const closedLines = ({
  version,
  issue,
  environment,
  gates,
  tags,
  backmerge,
  operations,
}: ClosedRelease): string[] => [
  `Release ${version} is closed: ${issue.url}`,
  ...gates.map(
    ({ id, status, summary }) =>
      `  ✓ ${environment}/${id}  ${status}${summary ? `  (${summary})` : ''}`,
  ),
  ...(tags.length
    ? tags.map(({ repo, tag, sha }) => `Tagged ${repo} ${sha.slice(0, 7)} as ${tag}`)
    : ['No repo changed, so none is tagged.']),
  ...backmerge.map(
    ({ repo, commits }) =>
      `Backmerge needed: ${repo} (${commits.length} commit${commits.length === 1 ? '' : 's'})`,
  ),
  ...operations.map(({ name, status }) =>
    status === 'done' ? `  ✓ ${name}` : `  - ${name} (nothing to do)`,
  ),
];

export async function close(options: CloseCommandOptions, context: CliContext): Promise<void> {
  const { cwd, output } = context;
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'close');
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

  const again = 'Run "mishka close" again to finish.';
  const closed = await interruptible(context, again, (signal) =>
    closeRelease(client, config, release, {
      at: new Date().toISOString(),
      actor,
      cwd,
      signal,
    }),
  );
  warnIgnored(output, closed.ignored);
  // Environment names in them come from GitHub.
  for (const warning of closed.warnings) output.fail(printableLine(`Warning: ${warning}`));
  if (options.json) output.note(printableJson(closed));
  else for (const line of closedLines(closed)) output.note(printableLine(line));
}

export function registerClose(program: Command, execute: Execute): void {
  program
    .command('close')
    .description('Close the open release: verify its deploys and gates, tag it and record it.')
    .option('--version <version>', 'the release to close, when more than one is open')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((options: CloseCommandOptions) => execute((context) => close(options, context)));
}
