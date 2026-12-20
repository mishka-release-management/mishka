import {
  createGitHubConfigReader,
  createLocalConfigReader,
  findRelease,
  isSemanticVersion,
  loadConfig,
  OpenFailedError,
  openRelease,
  planRelease,
  ReleaseAlreadyOpenError,
  type OpenedRelease,
  type ReleasePlan,
} from '@mishka-release/core';
import type { Command } from 'commander';
import { readCentralConfig } from '../central-config.js';
import type { CliContext } from '../context.js';
import { InterruptedError, UsageError } from '../errors.js';
import { requireMetaRepo } from '../meta-repo.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';
import { allowUnreviewedConfig, requireReviewedConfig } from '../reviewed-config.js';
import { requireOwner } from '../trust.js';

export interface OpenOptions {
  dryRun?: boolean;
  resume?: boolean;
  json?: boolean;
  allowUnreviewedConfig?: boolean;
}

const planJson = ({
  version,
  releaseId,
  manifest,
  prechecks,
  hooks,
  testing,
  operations,
}: ReleasePlan) => ({
  version,
  releaseId,
  manifest,
  prechecks: prechecks.map(({ repo, status, items }) => ({
    repo,
    status,
    items,
    wouldRun: hooks.filter(({ repos }) => repos.includes(repo)).map(({ label }) => label),
  })),
  // Every command that opening will run here, before any of them runs.
  commands: hooks,
  testing,
  operations,
});

function openedLines(version: string, { issue, operations }: OpenedRelease): string[] {
  return [
    `Release ${version} is open: ${issue.url}`,
    ...operations.map(({ name, status }) =>
      status === 'done' ? `  ✓ ${name}` : `  - ${name} (nothing to do)`,
    ),
  ];
}

/** Runs the write phase, passing Ctrl-C on to any hook and saying how to carry on. */
async function write(
  context: CliContext,
  version: string,
  open: (signal: AbortSignal) => Promise<OpenedRelease>,
): Promise<OpenedRelease> {
  const { signals } = context;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signals.on('SIGINT', stop);
  signals.on('SIGTERM', stop);
  signals.on('SIGHUP', stop);
  const resume = `Run "mishka open ${version} --resume" to finish.`;
  try {
    return await open(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) throw new InterruptedError(`Stopped. ${resume}`);
    if (!(error instanceof OpenFailedError)) throw error;
    const reason = error.message.replace(/\.$/, '');
    throw Object.assign(new Error(`Failed at ${error.operation}: ${reason}. ${resume}`), {
      exitCode: error.exitCode,
    });
  } finally {
    signals.off('SIGINT', stop);
    signals.off('SIGTERM', stop);
    signals.off('SIGHUP', stop);
  }
}

export async function open(
  version: string,
  options: OpenOptions,
  context: CliContext,
): Promise<void> {
  const { cwd, output } = context;
  if (!isSemanticVersion(version)) {
    throw new UsageError(`"${version}" is not a version such as 1.4.0.`);
  }
  const central = await readCentralConfig(cwd);
  const metaRepo = await requireMetaRepo(context, 'open');
  const github = await context.github();
  const actor = options.dryRun ? undefined : await requireOwner(github, central);
  const client = await requireReviewedConfig(context, github, metaRepo, {
    ...options,
    warnOnly: options.dryRun,
  });

  const existing =
    options.dryRun && !options.resume ? undefined : await findRelease(client, metaRepo, version);
  if (existing && !options.resume) {
    throw new ReleaseAlreadyOpenError(version, existing.issue.url);
  }

  // `mishka.yml` as it is here, and each repo's own file from its source branch.
  const local = createLocalConfigReader({ dir: cwd });
  const remote = createGitHubConfigReader(client, { repo: metaRepo });
  const { config, warnings } = await loadConfig({
    readCentral: () => local.readCentral(),
    readRepoFile: (repo, ref) => remote.readRepoFile(repo, ref),
  });
  for (const { message } of warnings) output.fail(printableLine(`Warning: ${message}`));

  const plan = await planRelease(client, config, {
    version,
    now: new Date(),
    ...(actor !== undefined && { actor }),
    ...(existing && { frozen: existing.manifest }),
  });
  if (options.dryRun) {
    output.note(printableJson(planJson(plan)));
    return;
  }

  const opened = await write(context, version, (signal) =>
    openRelease(client, config, plan, {
      metaRepo,
      resume: options.resume ?? false,
      signal,
      cwd,
    }),
  );
  if (options.json) output.note(printableJson(opened));
  else for (const line of openedLines(version, opened)) output.note(printableLine(line));
}

export function registerOpen(program: Command, execute: Execute): void {
  program
    .command('open')
    .description('Open a release: freeze each repo, run the prechecks and write the record.')
    .argument('<version>', 'the version to release, such as 1.4.0')
    .option('--dry-run', 'print what would be done as JSON, and write nothing')
    .option('--resume', 'finish opening a release that stopped partway')
    .addOption(allowUnreviewedConfig())
    .option('--json', 'print the result as JSON')
    .action((version: string, options: OpenOptions) =>
      execute((context) => open(version, options, context)),
    );
}
