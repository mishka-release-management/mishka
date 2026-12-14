import { resolve } from 'node:path';
import {
  APP_HOMEPAGE,
  appManifest,
  createAppFromManifest,
  GitHubApiError,
  UnusableAppError,
  viewerLogin,
  type CreatedApp,
} from '@mishka-release/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import {
  assignedKeys,
  checkWritable,
  isIgnoredByGit,
  readEnvFile,
  writeEnvFile,
} from '../env-file.js';
import { UsageError } from '../errors.js';
import { runManifestFlow } from '../manifest-flow.js';
import type { Execute } from '../program.js';
import { ask } from '../prompts.js';

const KEYS = ['MISHKA_APP_ID', 'MISHKA_PRIVATE_KEY', 'MISHKA_WEBHOOK_SECRET'];
/** GitHub's organization names. It goes into a URL path, so nothing else is let through. */
const ORG = /^[A-Za-z0-9-]+$/;

export interface AppCreateOptions {
  org?: string;
  webhookUrl?: string;
  name?: string;
  envFile: string;
  force?: boolean;
}

function webhookProblem(answer: string): string | undefined {
  const protocol = URL.canParse(answer) ? new URL(answer).protocol : '';
  return protocol === 'https:' || protocol === 'http:' ? undefined : 'Must be an http(s) URL';
}

/** Refuses a file that already holds any of the credentials, unless `force`. */
async function checkEnvFile(path: string, file: string, force: boolean): Promise<void> {
  const found = assignedKeys(await readEnvFile(path), KEYS);
  if (found.length && !force) {
    throw new UsageError(`${file} already sets ${found.join(', ')}. Use --force to replace them.`);
  }
}

/** The personal account's login, for the default name. No token is no failure. */
async function login(context: CliContext): Promise<string | undefined> {
  try {
    return await viewerLogin(await context.github());
  } catch {
    return undefined;
  }
}

/** The App's settings page, or the list of Apps when its slug is not known. */
const settingsUrl = (org: string | undefined, slug?: string) =>
  `https://github.com/${org ? `organizations/${org}/` : ''}settings/apps${slug ? `/${slug}` : ''}`;

/**
 * The App exists and its code is spent, so an answer that cannot be used must still say how
 * to finish by hand.
 */
function byHand(error: unknown, org: string | undefined, file: string): unknown {
  if (!(error instanceof UnusableAppError)) return error;
  const id = error.appId === undefined ? '' : ` Its App ID is ${error.appId}.`;
  return new GitHubApiError(
    `${error.message}\nGitHub created the App, but nothing was written to ${file}.${id}\n` +
      `Generate a private key and set a webhook secret in the App's settings, then add ` +
      `${KEYS.join(', ')} to ${file} yourself.\nSettings: ${settingsUrl(org, error.slug)}`,
  );
}

export async function appCreate(options: AppCreateOptions, context: CliContext): Promise<void> {
  const { output, prompter } = context;
  const { org, envFile: file } = options;
  const force = options.force ?? false;
  const path = resolve(context.cwd, file);

  // Before anything else, so that nobody creates an App whose credentials cannot be kept.
  await checkEnvFile(path, file, force);
  await checkWritable(path);

  if (org !== undefined && !ORG.test(org)) {
    throw new UsageError(`Invalid --org "${org}": use letters, digits and "-"`);
  }
  const webhookUrl = await ask(prompter, options.webhookUrl, '--webhook-url', {
    message: 'URL where your Mishka service will receive webhooks',
    validate: webhookProblem,
  });
  let name = options.name;
  if (name === undefined) {
    const owner = org ?? (await login(context));
    name = owner ? `Mishka (${owner})` : 'Mishka';
  }

  const client = await context.anonymousGithub();
  const account = org ? `organizations/${org}/` : '';

  const app = await runManifestFlow<CreatedApp>({
    action: `https://github.com/${account}settings/apps/new`,
    manifest: (redirectUrl) => appManifest({ name, url: APP_HOMEPAGE, webhookUrl, redirectUrl }),
    async complete(code) {
      const created = await createAppFromManifest(client, code).catch((error: unknown) => {
        throw byHand(error, org, file);
      });
      try {
        // The file may have changed while the person was in the browser.
        await checkEnvFile(path, file, force);
        await writeEnvFile(path, {
          MISHKA_APP_ID: String(created.id),
          MISHKA_WEBHOOK_SECRET: created.webhookSecret,
          MISHKA_PRIVATE_KEY: `"${created.privateKey.replace(/\r?\n/g, '\\n')}"`,
        });
      } catch (error) {
        const reason =
          error instanceof UsageError ? error.message : (error as NodeJS.ErrnoException).code;
        throw new UsageError(
          `GitHub created the App "${created.slug}", but its credentials were not written to ` +
            `${file}: ${reason}\nDelete the App, or generate new credentials for it, at ` +
            settingsUrl(org, created.slug),
        );
      }
      return created;
    },
    ready(url) {
      output.note(`Confirm the App in your browser. If none opens, visit ${url}`);
      // The URL above is the way in when there is no browser to open.
      context.openBrowser(url).catch(() => {});
    },
    startTimer: context.startTimer,
    signals: context.signals,
  });

  output.ok(`Created the App "${app.slug}"`);
  output.ok(`Wrote ${KEYS.join(', ')} to ${file}`);
  if (!(await isIgnoredByGit(path))) {
    output.fail(
      `Warning: git does not ignore ${file}. Add it to .gitignore so the private key is not committed.`,
    );
  }
  output.note(`Settings: ${settingsUrl(org, app.slug)}`);
  output.note(`Install it on your repositories: ${app.htmlUrl}/installations/new`);
}

export function registerAppCreate(program: Command, execute: Execute): void {
  program
    .command('app')
    .description("Manage your organization's Mishka GitHub App.")
    .command('create')
    .description('Register the App on GitHub and save its credentials to an env file.')
    .option('--org <org>', 'organization that will own the App (default: your account)')
    .option('--webhook-url <url>', 'where your Mishka service receives webhooks')
    .option('--name <name>', 'name of the App (default: Mishka (<org or login>))')
    .option('--env-file <path>', 'file the credentials are written to', '.env')
    .option('--force', 'replace credentials the env file already holds')
    .action((options: AppCreateOptions) => execute((context) => appCreate(options, context)));
}
