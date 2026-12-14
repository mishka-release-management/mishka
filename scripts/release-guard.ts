/**
 * Decides whether the release workflow may version or publish on this branch, and which tags
 * the App image gets. See docs/release.md.
 *
 *   node scripts/release-guard.ts check <branch> <mode>
 *   node scripts/release-guard.ts image-tags <branch> <version>
 *
 * <mode> is the changesets select-mode output: version, publish or none.
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';

export type Channel = 'next' | 'latest';
export type Mode = 'version' | 'publish' | 'none';

/** `.changeset/pre.json`, or null when the file does not exist. */
export interface PreState {
  mode: string;
  tag: string;
}

export type GuardResult = { ok: true; channel: Channel } | { ok: false; reason: string };

const CHANNELS: Record<string, Channel> = { develop: 'next', main: 'latest' };

export const PRE_TAG = 'next';

export function checkRelease(input: {
  branch: string;
  pre: PreState | null;
  mode: Mode;
}): GuardResult {
  const { branch, pre, mode } = input;
  const channel = CHANNELS[branch];
  if (!channel) {
    return { ok: false, reason: `Releases run only from develop or main, not from ${branch}.` };
  }

  if (channel === 'next') {
    if (pre?.mode !== 'pre' || pre.tag !== PRE_TAG) {
      return {
        ok: false,
        reason: `develop publishes to the "next" channel, so it must be in pre mode with the tag "next". Run "pnpm changeset pre enter next" on develop and merge that.`,
      };
    }
    return { ok: true, channel };
  }

  if (pre?.mode === 'pre') {
    return {
      ok: false,
      reason: `main is in changesets pre mode, which would publish "-${pre.tag}" versions as latest. Run "pnpm changeset pre exit" on the branch you promote to main.`,
    };
  }
  if (pre && mode === 'publish') {
    return {
      ok: false,
      reason: `main refuses to publish while .changeset/pre.json exists. Run "pnpm changeset pre exit" and merge the "Version Packages" pull request first.`,
    };
  }
  return { ok: true, channel };
}

/** The tags the App image is pushed with: the channel and the exact version. */
export function imageTags(branch: string, version: string): string[] {
  const channel = CHANNELS[branch];
  if (!channel) throw new Error(`No image channel for branch ${branch}.`);
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`Not a version: ${version}`);
  }
  return [channel, version];
}

export function readPreState(path = '.changeset/pre.json'): PreState | null {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const { mode, tag } = JSON.parse(text) as Partial<PreState>;
  return { mode: String(mode), tag: String(tag) };
}

function isMode(value: string | undefined): value is Mode {
  return value === 'version' || value === 'publish' || value === 'none';
}

function main(argv: string[]): number {
  const [command, branch, value] = argv;
  if (command === 'check' && branch && isMode(value)) {
    const result = checkRelease({ branch, pre: readPreState(), mode: value });
    if (!result.ok) {
      process.stderr.write(`::error title=Release refused::${result.reason}\n`);
      return 1;
    }
    process.stdout.write(`Releasing ${branch} to the "${result.channel}" channel (${value}).\n`);
    return 0;
  }
  if (command === 'image-tags' && branch && value) {
    process.stdout.write(`${imageTags(branch, value).join('\n')}\n`);
    return 0;
  }
  process.stderr.write(
    'usage: release-guard.ts check <branch> <version|publish|none>\n' +
      '       release-guard.ts image-tags <branch> <version>\n',
  );
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = main(process.argv.slice(2));
}
