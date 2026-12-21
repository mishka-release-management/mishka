/**
 * The sandbox: the guard that keeps the harness inside it, the reset, and the test-bed
 * preconditions (S3 and S4 of the test plan) that every suite starts from.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { hasTopic, type GitHubClient } from '@mishka-release/core';
import { parseDocument } from 'yaml';
import { split } from './github.js';
import {
  botLogin,
  metaRepo,
  SANDBOX_TOPIC,
  serviceRepo,
  SERVICES,
  type Settings,
} from './settings.js';

const run = promisify(execFile);

export class SandboxGuardError extends Error {
  override readonly name = 'SandboxGuardError';
}

/**
 * Throws unless the org's meta repo carries the sandbox topic. Every write the harness makes
 * is to a repo of this org, so this is the one check that keeps it out of real orgs.
 */
export async function guardSandbox(client: GitHubClient, org: string): Promise<void> {
  const repo = metaRepo(org);
  let sandbox: boolean;
  try {
    sandbox = await hasTopic(client, { repo, topic: SANDBOX_TOPIC });
  } catch (error) {
    throw new SandboxGuardError(
      `Refusing to run: ${org} has no readable ${repo} (${(error as Error).message})`,
      { cause: error },
    );
  }
  if (!sandbox) {
    throw new SandboxGuardError(
      `Refusing to run: ${repo} lacks the "${SANDBOX_TOPIC}" topic, so ${org} is not a sandbox`,
    );
  }
}

/** Runs the sandbox tool's reset: rewinds every repo, closes issues, deletes `rel/*` tags. */
export async function resetSandbox(settings: Settings): Promise<void> {
  const cli = join(settings.sandboxSetupDir, 'dist', 'cli.js');
  if (!existsSync(cli)) {
    throw new Error(
      `Sandbox reset failed: no built sandbox tool at ${cli}. Point E2E_SANDBOX_SETUP_DIR at your mishka-demo/sandbox-setup checkout (relative to e2e/, absolute, or ~/...) and run \`npm ci && npm run build\` there.`,
    );
  }
  try {
    await run(
      process.execPath,
      [cli, 'init', settings.org, '--reset', '--yes', '--app', settings.app.slug],
      { env: { ...process.env, GH_TOKEN: settings.token }, maxBuffer: 16 * 1024 * 1024 },
    );
  } catch (error) {
    const { stderr, stdout } = error as { stderr?: string; stdout?: string };
    throw new Error(`Sandbox reset failed: ${stderr || stdout || (error as Error).message}`, {
      cause: error,
    });
  }
}

/** Reads a file and its blob SHA from a repo's default branch, or null when it is missing. */
async function readFile(client: GitHubClient, repo: string, path: string) {
  try {
    const { data } = await client.rest.repos.getContent({ ...split(repo), path });
    if (Array.isArray(data) || data.type !== 'file') throw new Error(`${path} is not a file`);
    return { text: Buffer.from(data.content, 'base64').toString('utf8'), sha: data.sha };
  } catch (error) {
    if ((error as { status?: number }).status === 404) return null;
    throw error;
  }
}

/**
 * Edits `mishka.yml` in the meta repo with `change`, keeping its comments, and commits it only
 * when the text differs. Returns whether it committed.
 */
export async function editMetaConfig(
  client: GitHubClient,
  org: string,
  message: string,
  change: (config: ReturnType<typeof parseDocument>) => void,
): Promise<boolean> {
  return rewriteMetaConfig(client, org, message, (text) => {
    const document = parseDocument(text);
    change(document);
    return document.toString();
  });
}

/** Commits `change(text)` as `mishka.yml` when it differs. Returns whether it committed. */
async function rewriteMetaConfig(
  client: GitHubClient,
  org: string,
  message: string,
  change: (text: string) => string,
): Promise<boolean> {
  const repo = metaRepo(org);
  const file = await readFile(client, repo, 'mishka.yml');
  if (!file) throw new Error(`${repo} has no mishka.yml; reset the sandbox`);
  const text = change(file.text);
  if (text === file.text) return false;
  await client.rest.repos.createOrUpdateFileContents({
    ...split(repo),
    path: 'mishka.yml',
    message,
    content: Buffer.from(text).toString('base64'),
    sha: file.sha,
  });
  return true;
}

/** The meta repo's `mishka.yml` as text. */
export async function readMetaConfig(client: GitHubClient, org: string): Promise<string> {
  const file = await readFile(client, metaRepo(org), 'mishka.yml');
  if (!file) throw new Error(`${metaRepo(org)} has no mishka.yml; reset the sandbox`);
  return file.text;
}

/** Writes `mishka.yml` back as `text`, if it differs. */
export function writeMetaConfig(client: GitHubClient, org: string, text: string, message: string) {
  return rewriteMetaConfig(client, org, message, () => text);
}

/** S3: the CLI trusts the App's events, so the two never record one event twice (K14). */
export function ensureBotLogin(client: GitHubClient, settings: Settings): Promise<boolean> {
  return editMetaConfig(client, settings.org, 'e2e: set release.bot', (config) => {
    if (config.getIn(['release', 'bot']) !== botLogin(settings)) {
      config.setIn(['release', 'bot'], botLogin(settings));
    }
  });
}

/** S4: the App's deployment protection rule on every service's uat and prod. */
export async function ensureProtectionRules(
  client: GitHubClient,
  settings: Settings,
  environments: readonly string[] = ['uat', 'prod'],
): Promise<number> {
  const integrationId = Number(settings.app.id);
  let added = 0;
  for (const service of SERVICES) {
    for (const environment of environments) {
      const params = {
        ...split(serviceRepo(settings.org, service)),
        environment_name: environment,
      };
      const { data } = await client.rest.repos.getAllDeploymentProtectionRules(params);
      const has = (data.custom_deployment_protection_rules ?? []).some(
        (rule) => rule.app?.id === integrationId,
      );
      if (has) continue;
      await client.rest.repos.createDeploymentProtectionRule({
        ...params,
        integration_id: integrationId,
      });
      added += 1;
    }
  }
  return added;
}

/** Removes the App's rule from one environment, for B15; `ensureProtectionRules` puts it back. */
export async function removeProtectionRule(
  client: GitHubClient,
  settings: Settings,
  service: (typeof SERVICES)[number],
  environment: string,
): Promise<void> {
  const params = { ...split(serviceRepo(settings.org, service)), environment_name: environment };
  const { data } = await client.rest.repos.getAllDeploymentProtectionRules(params);
  for (const rule of data.custom_deployment_protection_rules ?? []) {
    if (rule.app?.id !== Number(settings.app.id) || rule.id === undefined) continue;
    await client.rest.repos.disableDeploymentProtectionRule({
      ...params,
      protection_rule_id: rule.id,
    });
  }
}

/** A fresh clone of the meta repo, the CLI's working directory for one suite. */
export async function cloneMeta(
  settings: Settings,
): Promise<{ dir: string; remove(): Promise<void> }> {
  const parent = await mkdtemp(join(tmpdir(), 'mishka-e2e-'));
  const dir = join(parent, 'demo-meta');
  // The token goes in a header for this one command, never into the clone's config.
  const auth = Buffer.from(`x-access-token:${settings.token}`).toString('base64');
  await run('git', [
    '-c',
    `http.extraHeader=Authorization: Basic ${auth}`,
    'clone',
    '--quiet',
    `https://github.com/${metaRepo(settings.org)}.git`,
    dir,
  ]);
  return { dir, remove: () => rm(parent, { recursive: true, force: true }) };
}

/** Brings the clone up to date with the meta repo, after a config change. */
export async function pullMeta(settings: Settings, dir: string): Promise<void> {
  const auth = Buffer.from(`x-access-token:${settings.token}`).toString('base64');
  await run(
    'git',
    ['-c', `http.extraHeader=Authorization: Basic ${auth}`, 'pull', '--quiet', '--ff-only'],
    {
      cwd: dir,
    },
  );
}

/** Reset, preconditions and a clone: what every suite starts from. */
export async function prepareSuite(
  client: GitHubClient,
  settings: Settings,
  { reset = true }: { reset?: boolean } = {},
) {
  await guardSandbox(client, settings.org);
  if (reset) await resetSandbox(settings);
  await ensureBotLogin(client, settings);
  await ensureProtectionRules(client, settings);
  return cloneMeta(settings);
}
