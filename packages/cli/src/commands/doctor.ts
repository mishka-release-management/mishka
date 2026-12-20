import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import {
  checkAppInstallations,
  checkPermissions,
  createLocalConfigReader,
  parseCentralConfig,
  type AppCredentials,
  type AppInstallationReport,
  type PermissionCheck,
  type PermissionReport,
  type TokenIdentity,
} from '@mishka-release/core';
import type { Command } from 'commander';
import type { CliContext } from '../context.js';
import { readEnvFile } from '../env-file.js';
import { UsageError, ValidationError } from '../errors.js';
import type { Output } from '../output.js';
import type { Execute } from '../program.js';

const NO_META_REPO =
  'Cannot tell which repository is the meta repo: run "mishka doctor" at the root of the ' +
  'meta repo, with a GitHub "origin" remote.';

function printCheck(output: Output, repo: string, check: PermissionCheck): void {
  const { permission, status, httpStatus } = check;
  if (status === 'ok') output.ok(`${permission}: OK`);
  else if (status === 'missing') output.fail(`✗ ${permission}: MISSING for ${repo}`);
  else output.fail(`✗ ${permission}: unknown for ${repo} (GitHub answered ${httpStatus})`);
}

function describeToken({ login, scopes }: TokenIdentity): string {
  const owner = login ? `belongs to @${login}` : 'belongs to no user';
  if (!scopes) return `Token: ${owner}; fine-grained or other token without scopes`;
  return `Token: ${owner}; classic or OAuth token with scopes: ${scopes.join(', ') || 'none'}`;
}

function print(output: Output, { repos, token, teams }: PermissionReport): void {
  for (const { repo, reachable, checks } of repos) {
    output.note(repo);
    if (!reachable) output.fail(`✗ ${repo} is unreachable: not found or not accessible`);
    for (const check of checks) printCheck(output, repo, check);
  }
  if (teams) {
    output.note(teams.team);
    if (teams.check.status === 'ok') output.ok(`${teams.check.permission}: OK`);
    else {
      output.fail(
        `✗ ${teams.check.permission}: MISSING for the org of ${teams.team}, so team ` +
          'approvers cannot be checked: grant the "Members: read" organization permission',
      );
    }
  }
  output.note(describeToken(token));
}

const APP_KEYS = ['MISHKA_APP_ID', 'MISHKA_PRIVATE_KEY'] as const;

/**
 * The App's ID and key. Each comes from the environment when it is set and not empty there, and
 * otherwise from `.env` in the current directory, where `mishka app create` writes them. Nothing
 * else in that file is used, and none of it is ever printed.
 */
async function appCredentials({ cwd, env }: CliContext): Promise<AppCredentials> {
  const set = (value: string | undefined) => value?.trim() || undefined;
  const file = APP_KEYS.every((key) => set(env[key]))
    ? {}
    : parseEnv(await readEnvFile(resolve(cwd, '.env')));
  const [appId, privateKey] = APP_KEYS.map((key) => set(env[key]) ?? set(file[key]));
  if (!appId || !privateKey) {
    const missing = [!appId && APP_KEYS[0], !privateKey && APP_KEYS[1]].filter(Boolean);
    throw new UsageError(
      `"mishka doctor --app" needs ${missing.join(' and ')}: set ` +
        `${missing.length > 1 ? 'them' : 'it'} in the environment or in .env here.`,
    );
  }
  return { appId, privateKey };
}

function printApp(output: Output, { repos }: AppInstallationReport): void {
  for (const { repo, installed, suspended, missingPermissions, missingEvents } of repos) {
    output.note(repo);
    if (!installed) {
      output.fail(`✗ ${repo} is unreachable by the App: install it on ${repo}`);
      continue;
    }
    if (suspended) output.fail(`✗ The App's installation is suspended for ${repo}`);
    for (const { permission, needed, granted } of missingPermissions) {
      const has = granted ? ` (it has ${granted})` : '';
      output.fail(`✗ Permission ${permission}: ${needed} is MISSING for ${repo}${has}`);
    }
    for (const event of missingEvents) {
      output.fail(`✗ Event ${event} is not subscribed for ${repo}`);
    }
    if (!suspended && !missingPermissions.length && !missingEvents.length) {
      output.ok('The App is installed with every permission and event');
    }
  }
}

export interface DoctorOptions {
  json?: boolean;
  app?: boolean;
}

export async function doctor(options: DoctorOptions, context: CliContext): Promise<void> {
  // Read before connecting, so that a bad file is reported without a token.
  const { text, file } = await createLocalConfigReader({ dir: context.cwd }).readCentral();
  const config = parseCentralConfig(text, file);
  const metaRepo = await context.originRepo(context.cwd);
  if (!metaRepo) throw new UsageError(NO_META_REPO);

  let report: PermissionReport | AppInstallationReport;
  if (options.app) {
    const jwtClient = await context.appGithub(await appCredentials(context));
    const repos = [metaRepo, ...config.repos.map(({ repo }) => repo)];
    const teams = config.environments.some(({ gates = [] }) =>
      gates.some((gate) => gate.type === 'signoff' && gate.approvers.some((a) => a.includes('/'))),
    );
    report = await checkAppInstallations(jwtClient, repos, { teams });
  } else {
    report = await checkPermissions(await context.github(), config, { metaRepo });
  }
  if (options.json) context.output.note(JSON.stringify(report, null, 2));
  else if ('token' in report) print(context.output, report);
  else printApp(context.output, report);
  if (!report.ok) throw new ValidationError('mishka doctor found problems.');
}

export function registerDoctor(program: Command, execute: Execute): void {
  program
    .command('doctor')
    .description('Check the token has every permission Mishka needs on every listed repository.')
    .option(
      '--app',
      "check the GitHub App's installation instead, with MISHKA_APP_ID and MISHKA_PRIVATE_KEY " +
        'from the environment, or else from .env here',
    )
    .option('--json', 'print the result as JSON')
    .action((options: DoctorOptions) => execute((context) => doctor(options, context)));
}
