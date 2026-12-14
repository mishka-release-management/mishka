import {
  applySandbox,
  missingSandboxScopes,
  planSandbox,
  viewerIdentity,
  type SandboxPlan,
} from '@mishka/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { UsageError } from '../errors.js';
import { printableJson, printableLine } from '../output.js';
import type { Execute } from '../program.js';

export interface SandboxInitOptions {
  reset?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  app?: string;
  json?: boolean;
}

const GUIDE = 'docs/sandbox.md';

function appInstall(org: string, slug: string | undefined) {
  return slug
    ? { url: `https://github.com/apps/${slug}/installations/new`, hint: undefined }
    : {
        url: `https://github.com/organizations/${org}/settings/installations`,
        hint: 'No App yet? Run "mishka app create" first.',
      };
}

function nextSteps(org: string, install: ReturnType<typeof appInstall>): string[] {
  return [
    `Install a Mishka App on ${org} if you want the App to take part: ${install.url}` +
      (install.hint ? ` (${install.hint})` : ''),
    `Clone the meta repo: git clone https://github.com/${org}/demo-meta`,
    `Follow the walkthrough in ${GUIDE}: mishka doctor, then mishka open 0.1.0.`,
  ];
}

function summarize(plan: SandboxPlan, options: SandboxInitOptions) {
  const upToDate = plan.steps.length === 0;
  const install = appInstall(plan.org, options.app);
  return {
    org: plan.org,
    dryRun: options.dryRun ?? false,
    reset: plan.reset,
    upToDate,
    written: !options.dryRun && !upToDate,
    repos: plan.links.repos,
    project: plan.links.project,
    notes: plan.notes,
    app: { installUrl: install.url, ...(install.hint ? { hint: install.hint } : {}) },
    nextSteps: nextSteps(plan.org, install),
  };
}

/** Stops, before any write, when a reset has nobody to confirm it. */
function requireConfirmation(options: SandboxInitOptions, context: CliContext): void {
  // With --json the steps are not printed, so there is nothing to confirm against.
  if (options.reset && !options.dryRun && !options.yes && (!context.prompter || options.json)) {
    throw new UsageError(
      'Nothing was written. --reset closes open issues and pull requests and rewinds every ' +
        'branch, so it needs your confirmation: run it in a terminal without --json, or pass --yes.',
    );
  }
}

export async function sandboxInit(
  org: string,
  options: SandboxInitOptions,
  context: CliContext,
): Promise<void> {
  const { output } = context;
  requireConfirmation(options, context);

  const client = await context.github();
  const { login, scopes } = await viewerIdentity(client);
  const missing = missingSandboxScopes(scopes);
  if (missing.length) {
    throw new UsageError(
      `Nothing was written. Your token lacks the ${missing.join(', ')} scope` +
        `${missing.length > 1 ? 's' : ''}. Add ${missing.length > 1 ? 'them' : 'it'} with:\n` +
        `  gh auth refresh -h github.com -s ${missing.join(',')}`,
    );
  }

  const plan = await planSandbox(client, { org, owner: login, reset: options.reset ?? false });
  const say = (line: string) => {
    if (!options.json) output.note(line);
  };

  const warnings: string[] = [];
  if (options.dryRun) {
    for (const { description } of plan.steps) say(`would ${description}`);
  } else {
    if (options.reset && !options.yes && plan.steps.length) {
      for (const { description } of plan.steps) say(`would ${description}`);
      const prompter = context.prompter!;
      if (
        !(await prompter.confirm(
          `Reset the sandbox in ${org}? This changes the ${plan.steps.length} things above.`,
        ))
      ) {
        throw new UsageError('Nothing was written: the reset was cancelled.');
      }
    }
    await applySandbox(client, plan, ({ step, warning }) => {
      if (!options.json) output.ok(printableLine(step.done));
      if (warning) {
        warnings.push(warning);
        output.fail(`Warning: ${printableLine(warning)}`);
      }
    });
  }

  const summary = summarize(plan, options);
  if (options.json) {
    const steps = plan.steps.map(({ description, done }) => ({ description, done }));
    output.note(printableJson({ ...summary, steps, warnings }));
    return;
  }

  say('');
  if (summary.upToDate) say(`The sandbox in ${org} is up to date: nothing needed writing.`);
  else if (options.dryRun)
    say(`Dry run: ${plan.steps.length} steps would run. Nothing was written.`);
  else say(`The sandbox in ${org} is ready.`);
  for (const note of plan.notes) say(printableLine(note));
  say('');
  say('Repositories:');
  for (const { url } of plan.links.repos) say(`  ${url}`);
  say(`Project: ${plan.links.project}`);
  say('');
  say('Next steps:');
  summary.nextSteps.forEach((line, index) => say(`  ${index + 1}. ${line}`));
}

export function registerSandbox(program: Command, execute: Execute): void {
  const sandbox = program
    .command('sandbox')
    .description('Stand up and reset a poly-repo demo organization to try Mishka in.');
  sandbox
    .command('init')
    .description('Create the demo repos, Project and seeded release in an organization you made.')
    .argument('<org>', 'an empty organization you administer')
    .option('--reset', 'put every repo back to the seeded scenario')
    .option('--dry-run', 'list what would be written, and write nothing')
    .option('--yes', 'confirm a reset without asking')
    .option('--app <slug>', 'the slug of your Mishka App, to print its install link')
    .option('--json', 'print the steps and the summary as JSON')
    .action((org: string, options: SandboxInitOptions) =>
      execute((context) => sandboxInit(org, options, context)),
    );
}
