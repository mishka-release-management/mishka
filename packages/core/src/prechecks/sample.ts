/**
 * Hook input made up from a local checkout, so a hook can be tried without opening a release.
 * The release is a placeholder; the repository, commits and changed files are the real ones.
 */
import { basename, resolve } from 'node:path';
import { ConfigError } from '../config/errors.js';
import { parseCentralConfig } from '../config/parse.js';
import { createLocalConfigReader } from '../config/readers/local.js';
import { originRepo, runGit, type GitRunner } from '../github/remote.js';
import { HookInputV1, type HookInput } from './contract.js';

/** Stand-ins for `base` and `head` where there is no commit to name. */
const NO_BASE = '0'.repeat(40);
const NO_HEAD = '1'.repeat(40);

export interface SampleHookOptions {
  cwd: string;
  stage: HookInput['stage'];
  /** Defaults to the first environment in `mishka.yml`, or `test` without one. */
  environment?: string | undefined;
}

async function firstEnvironment(dir: string): Promise<string | undefined> {
  let source;
  try {
    source = await createLocalConfigReader({ dir }).readCentral();
  } catch (error) {
    // The local reader's only `ConfigError` is a missing file.
    if (error instanceof ConfigError) return undefined;
    throw error;
  }
  return parseCentralConfig(source.text, source.file).environments[0]?.name;
}

/** The last two commits and what changed between them. */
async function commits(cwd: string, git: GitRunner) {
  const revision = async (name: string) => {
    try {
      return (await git(['rev-parse', '--verify', name], cwd)).trim();
    } catch {
      // No such commit, not a git repository, or no git at all.
      return undefined;
    }
  };
  const head = await revision('HEAD');
  if (head === undefined) return { base: NO_BASE, head: NO_HEAD, changed_files: [] };
  // A repository with one commit has nothing before it.
  const base = (await revision('HEAD~1')) ?? head;
  // `-z` keeps paths as they are; without it git quotes unusual ones.
  const diff = await git(['diff', '--name-only', '-z', base, head], cwd);
  return { base, head, changed_files: diff.split('\0').filter(Boolean) };
}

export async function sampleHookInput(
  { cwd, stage, environment }: SampleHookOptions,
  git: GitRunner = runGit,
): Promise<HookInput> {
  const directory = basename(resolve(cwd));
  const fullName = (await originRepo(cwd, git)) ?? `local/${directory}`;
  return HookInputV1.parse({
    contract: 1,
    release: { version: '0.0.0-test', id: 'rel/0.0.0-test', issue: 1 },
    stage,
    environment: environment ?? (await firstEnvironment(cwd)) ?? 'test',
    repo: { name: fullName.slice(fullName.indexOf('/') + 1), full_name: fullName },
    manifest_rev: 1,
    ...(await commits(cwd, git)),
  });
}
