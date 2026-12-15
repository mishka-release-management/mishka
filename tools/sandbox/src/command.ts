import { Command, CommanderError } from 'commander';
import { UsageError } from './errors.js';
import { findToken, createGitHubClient, type GitHubClient } from './github.js';
import { createOutput, printableJson, printableLine, printable, type Output } from './output.js';
import { terminalPrompter, type Prompter } from './prompts.js';
import { GUIDE, RUN } from './run.js';
import {
  applySandbox,
  missingSandboxScopes,
  planSandbox,
  type SandboxPlan,
} from './sandbox/index.js';
import { viewerIdentity } from './adapters/users.js';

export interface SandboxInitOptions {
  reset?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  app?: string;
  json?: boolean;
}

/** Everything the command touches outside itself, so tests can replace it. */
export interface Context {
  output: Output;
  /** Undefined when there is no terminal to ask in. */
  prompter: Prompter | undefined;
  /** The one client of this run. Rejects when there is no token. */
  github(): Promise<GitHubClient>;
}

export function createContext(options: Partial<Context> = {}): Context {
  const output = options.output ?? createOutput();
  let client: Promise<GitHubClient> | undefined;
  return {
    output,
    prompter:
      'prompter' in options ? options.prompter : process.stdin.isTTY ? terminalPrompter : undefined,
    github:
      options.github ??
      (() =>
        (client ??= createGitHubClient({
          token: () => findToken(),
          warn: (message) => output.fail(message),
        }))),
  };
}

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
    `Follow the walkthrough at ${GUIDE}: mishka doctor, then mishka open 0.1.0.`,
    `To put the sandbox back later: ${RUN} init ${org} --reset`,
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
function requireConfirmation(options: SandboxInitOptions, context: Context): void {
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
  context: Context,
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

/** 0 success, 1 a mistake or a refusal, 2 a GitHub API or auth error. */
function exitCodeFor(error: unknown): 0 | 1 | 2 {
  return (error as { exitCode?: unknown } | null)?.exitCode === 2 ? 2 : 1;
}

/** Parses the arguments after `mishka-sandbox`, runs the command and resolves with the exit code. */
export async function run(argv: string[], context: Context): Promise<number> {
  let exitCode: 0 | 1 | 2 = 0;
  const program = new Command('mishka-sandbox')
    .description('Stand up and reset a poly-repo demo organization to try Mishka in.')
    .exitOverride()
    .configureOutput({
      writeOut: (text) => context.output.note(text.trimEnd()),
      writeErr: (text) => context.output.fail(text.trimEnd()),
    });

  program
    .command('init')
    .description('Create the demo repos, Project and seeded release in an organization you made.')
    .argument('<org>', 'an empty organization you administer')
    .option('--reset', 'put every repo back to the seeded scenario')
    .option('--dry-run', 'list what would be written, and write nothing')
    .option('--yes', 'confirm a reset without asking')
    .option('--app <slug>', 'the slug of your Mishka App, to print its install link')
    .option('--json', 'print the steps and the summary as JSON')
    .action(async (org: string, options: SandboxInitOptions) => {
      try {
        await sandboxInit(org, options, context);
      } catch (error) {
        // Messages can quote issue titles and comments.
        context.output.fail(printable(error instanceof Error ? error.message : String(error)));
        if ((error as { status?: unknown } | null)?.status === 401) {
          context.output.fail('Check GH_TOKEN, or run "gh auth login".');
        }
        exitCode = exitCodeFor(error);
      }
    });

  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (error) {
    // Help and usage errors: commander has printed them already.
    if (error instanceof CommanderError) return error.exitCode;
    throw error;
  }
  return exitCode;
}
