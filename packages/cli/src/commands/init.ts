import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  addTopic,
  createRepo,
  GitHubAuthError,
  hasTopic,
  isRepoFullName,
  META_REPO_TOPIC,
  PLACEHOLDER_APPROVER,
  renderCentralConfig,
  suggestMetaRepoName,
  viewerLogin,
  type GitHubClient,
  type ScaffoldAnswers,
} from '@mishka/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { UsageError } from '../errors.js';
import type { Execute } from '../program.js';
import type { Prompter } from '../prompts.js';

const FILE = 'mishka.yml';
const EXISTS = `${FILE} already exists. Use --force to overwrite it.`;
/** GitHub's own limits on organization and repository names. */
const GITHUB_NAME = /^[A-Za-z0-9._-]+$/;

export interface InitOptions {
  repo?: string[];
  source?: string;
  target?: string;
  force?: boolean;
  createRepo?: boolean;
  org?: string;
  product?: string;
  singleTrain?: boolean;
  name?: string;
}

type Repo = ScaffoldAnswers['repos'][number];

const required = (answer: string) => (answer ? undefined : 'An answer is required');

const githubName = (answer: string) =>
  GITHUB_NAME.test(answer) ? undefined : 'Use letters, digits, ".", "_" and "-"';

/** The flag's value, else the answer to a question, else a failure that names the flag. */
async function ask(
  prompter: Prompter | undefined,
  value: string | undefined,
  flag: string,
  question: Parameters<Prompter['text']>[0],
): Promise<string> {
  if (value !== undefined) {
    const problem = question.validate?.(value);
    if (problem) throw new UsageError(`Invalid ${flag} "${value}": ${problem}`);
    return value;
  }
  if (prompter) return prompter.text(question);
  if (question.defaultValue !== undefined) return question.defaultValue;
  throw new UsageError(`Missing ${flag}: it is required when there is no terminal to ask in.`);
}

function parseRepoFlag(value: string): Pick<Repo, 'name' | 'repo'> {
  const split = value.indexOf('=');
  const name = value.slice(0, split);
  const repo = value.slice(split + 1);
  if (split < 1 || !repo) {
    throw new UsageError(`Invalid --repo "${value}": expected <name>=<owner/repo>`);
  }
  return { name, repo };
}

async function askForRepos(prompter: Prompter): Promise<Pick<Repo, 'name' | 'repo'>[]> {
  const repos: Pick<Repo, 'name' | 'repo'>[] = [];
  for (;;) {
    const repo = await prompter.text({
      message: repos.length
        ? 'Next repository (owner/name), or leave empty to finish'
        : 'Repository that ships in a release (owner/name), in deploy order',
      validate: (answer) => {
        if (!answer && repos.length) return undefined;
        return isRepoFullName(answer) ? undefined : 'Must be "owner/name"';
      },
    });
    if (!repo) return repos;

    const taken = new Set(repos.map(({ name }) => name));
    const short = repo.slice(repo.indexOf('/') + 1);
    const name = await prompter.text({
      message: `Short name for ${repo}`,
      ...(taken.has(short) ? {} : { defaultValue: short }),
      validate: (answer) => {
        if (!answer) return 'An answer is required';
        return taken.has(answer) ? `"${answer}" is already used` : undefined;
      },
    });
    repos.push({ name, repo });
  }
}

async function gatherRepos(options: InitOptions, context: CliContext): Promise<Repo[]> {
  const { prompter } = context;
  let named = (options.repo ?? []).map(parseRepoFlag);
  if (!named.length) {
    if (!prompter) {
      throw new UsageError(
        'Missing --repo <name>=<owner/repo>: it is required when there is no terminal to ask in.',
      );
    }
    named = await askForRepos(prompter);
  }

  const source = await ask(prompter, options.source, '--source', {
    message: 'Branch releases are cut from',
    defaultValue: 'develop',
  });
  const target = await ask(prompter, options.target, '--target', {
    message: 'Branch releases ship to',
    defaultValue: 'main',
  });
  return named.map((repo) => ({ ...repo, source, target }));
}

/** The organization and name of the meta repo `--create-repo` makes. */
async function gatherNewRepo(options: InitOptions, context: CliContext) {
  const { prompter } = context;
  const org = await ask(prompter, options.org, '--org', {
    message: 'Organization to create the meta repo in',
    validate: (answer) => required(answer) ?? githubName(answer),
  });

  let suggestion: string | undefined;
  if (options.name === undefined) {
    let { product, singleTrain = false } = options;
    if (product === undefined && !singleTrain && prompter) {
      singleTrain = await prompter.confirm('Does this organization have a single release train?');
      if (!singleTrain) {
        product = await prompter.text({ message: 'Product name', validate: required });
      }
    }
    if (singleTrain) suggestion = suggestMetaRepoName({ singleTrain });
    else if (product) suggestion = suggestMetaRepoName({ product });
    else if (!prompter) {
      throw new UsageError('Missing --name: give it, or --product or --single-train.');
    }
  }

  const name = await ask(prompter, options.name, '--name', {
    message: 'Repository name',
    ...(suggestion ? { defaultValue: suggestion } : {}),
    validate: (answer) => required(answer) ?? githubName(answer),
  });
  return { org, name };
}

/** The signed-in user, to sign off by default. The placeholder covers every failure. */
async function currentApprover(context: CliContext): Promise<string | undefined> {
  try {
    return `@${await viewerLogin(await context.github())}`;
  } catch {
    return undefined;
  }
}

function checkFlags(options: InitOptions): void {
  if (!options.createRepo) {
    const stray = (
      [
        ['--org', options.org],
        ['--product', options.product],
        ['--single-train', options.singleTrain],
        ['--name', options.name],
      ] as const
    ).find(([, value]) => value !== undefined);
    if (stray) throw new UsageError(`${stray[0]} only applies with --create-repo.`);
  }
  if (options.singleTrain && options.product !== undefined) {
    throw new UsageError('Give --single-train or --product, not both.');
  }
}

async function writeConfig(path: string, text: string, force: boolean): Promise<void> {
  try {
    // "wx" fails if the file appeared since the check.
    await writeFile(path, text, { flag: force ? 'w' : 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new UsageError(EXISTS);
    throw error;
  }
}

/**
 * An existing repository with the topic is this command's own, from an earlier run. Any other
 * is somebody's, and becomes the meta repo only if the user says so.
 */
async function confirmAdoption(
  context: CliContext,
  client: GitHubClient,
  repo: string,
): Promise<void> {
  if (await hasTopic(client, { repo, topic: META_REPO_TOPIC })) return;
  if (!context.prompter) {
    throw new UsageError(`${repo} already exists and is not a meta repo; choose another --name.`);
  }
  if (!(await context.prompter.confirm(`${repo} already exists. Use it as the meta repo?`))) {
    throw new UsageError(`Nothing was written: ${repo} was left as it is.`);
  }
}

/** Gives the meta repo its topic, or says how to when that cannot be done yet. */
async function tagMetaRepo(context: CliContext, repo: string | undefined): Promise<void> {
  const { output } = context;
  const later = (target: string) => `gh repo edit ${target} --add-topic ${META_REPO_TOPIC}`;
  if (!repo) {
    output.note(
      `No topic added: this directory is not the root of a repository with a GitHub origin remote. ` +
        `Once the meta repo is on GitHub, run: ${later('<owner/name>')}`,
    );
    return;
  }
  try {
    const added = await addTopic(await context.github(), { repo, topic: META_REPO_TOPIC });
    output.ok(
      added
        ? `Added the topic "${META_REPO_TOPIC}" to ${repo}`
        : `${repo} already has the topic "${META_REPO_TOPIC}"`,
    );
  } catch (error) {
    // No token is not a failure: the file is written, and the topic can be added by hand.
    if (error instanceof GitHubAuthError) {
      output.note(
        `No topic added: no GitHub token was found. To add it later, run: ${later(repo)}`,
      );
      return;
    }
    output.fail(`${FILE} was written, but adding the topic to ${repo} failed.`);
    output.fail(`To add it later, run: ${later(repo)}`);
    throw error;
  }
}

export async function init(options: InitOptions, context: CliContext): Promise<void> {
  const { output } = context;
  const path = join(context.cwd, FILE);
  const force = options.force ?? false;

  // Before any question, so nobody answers them only to be refused.
  if (!force && existsSync(path)) throw new UsageError(EXISTS);
  checkFlags(options);

  // Creating a repository needs a token, so fail on that before asking anything.
  const client = options.createRepo ? await context.github() : undefined;
  const repos = await gatherRepos(options, context);
  const newRepo = client ? await gatherNewRepo(options, context) : undefined;
  const approver = await currentApprover(context);
  // Rendered before any write, so that bad answers change nothing.
  const text = renderCentralConfig({ repos, ...(approver ? { approver } : {}) });

  let metaRepo: string | undefined;
  if (client && newRepo) {
    const { fullName, created } = await createRepo(client, { ...newRepo, private: true });
    if (!created) await confirmAdoption(context, client, fullName);
    output.ok(created ? `Created ${fullName} (private)` : `${fullName} already exists; using it`);
    metaRepo = fullName;
  }

  await writeConfig(path, text, force);
  output.ok(`Wrote ${FILE}`);
  if (!approver) output.note(`Replace ${PLACEHOLDER_APPROVER} in ${FILE} with your approvers.`);

  await tagMetaRepo(context, metaRepo ?? (await context.originRepo(context.cwd)));
  if (metaRepo) output.note(`Commit ${FILE} and push it to https://github.com/${metaRepo}.`);
}

export function registerInit(program: Command, execute: Execute): void {
  program
    .command('init')
    .description('Write mishka.yml for the repositories that ship together.')
    .option(
      '--repo <name=owner/repo>',
      'a repository in the release, repeatable, in deploy order',
      (value: string, repos: string[] = []) => [...repos, value],
    )
    .option('--source <branch>', 'branch releases are cut from (default: develop)')
    .option('--target <branch>', 'branch releases ship to (default: main)')
    .option('--force', 'overwrite an existing mishka.yml')
    .option('--create-repo', 'create the private meta repo in an organization')
    .option('--org <org>', 'organization for --create-repo')
    .option('--product <name>', 'product name, to suggest <product>-releases')
    .option('--single-train', 'the organization has one release train: suggest mishka-releases')
    .option('--name <repo>', 'name of the meta repo to create')
    .action((options: InitOptions) => execute((context) => init(options, context)));
}
