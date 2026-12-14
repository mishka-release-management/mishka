/**
 * Records that the gates of the release's current environment have passed, as soon as they have
 * (#55). Nobody asked for it, so it writes only when every gate passes and something is not yet
 * recorded, and only for a release whose issue still says what its trusted events say.
 */
import type { ResolvedConfig } from '../config/loader.js';
import { compareRefs } from '../github/adapters/compare.js';
import { getIssue, type Issue } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import type { runHook } from '../prechecks/hooks.js';
import { readIssueEvents, trustFrom, type AuditEvent, type EventTrust } from '../state/events.js';
import type { OpenRelease } from './find.js';
import { gateChecker, GatesOpenError, recordGates } from './gate-check.js';
import { notChecked, ReleaseUsageError, unchangedManifest } from './record.js';

export interface RecordPassedOptions {
  /** The events' time. */
  at: string;
  /** The App's bot login, which is who records. */
  bot: string;
  /** Where command gates run. */
  cwd?: string;
  /** Aborting stops a running gate hook; nothing more is written to the issue. */
  signal?: AbortSignal;
  /** Replaces the hook runner. */
  runHook?: typeof runHook;
}

export type PassedGates = { environment: string } & (
  | { outcome: 'recorded'; events: AuditEvent[] }
  /** Everything that has passed is on record already. */
  | { outcome: 'none' }
  | { outcome: 'open' }
  /** The release is not one that may be recorded as it stands. */
  | { outcome: 'refused'; reason: string }
);

/**
 * Why the release, as its issue has it, is not what its trusted events recorded, or `undefined`.
 * Anyone who can edit the issue can edit the manifest and the title, and a hook asked about an
 * edited one would leave a pass that still counts once the edit is undone.
 */
async function distrusted(
  client: GitHubClient,
  config: ResolvedConfig,
  { repo, issue, manifest, version }: OpenRelease,
  trust: EventTrust,
): Promise<string | undefined> {
  const read = await readIssueEvents(client, { repo, number: issue.number }, trust);
  const events = read.events.map(({ event }) => event);
  if (events.some(({ type }) => type === 'release.closed')) return 'the release was closed';
  if (events.some(({ type }) => type === 'release.cancelled')) return 'the release was cancelled';

  if (!events.some((event) => event.type === 'release.opened' && event.version === version)) {
    return `no trusted event says release ${version} was opened here`;
  }
  const revisions = events.flatMap((event) => (event.type === 'manifest.revised' ? [event] : []));
  // Each revision names the repos it moved, so the last to name a repo gives its SHA.
  const shas = new Map(
    revisions.flatMap(({ repos }) => repos.map(({ repo, new_sha }) => [repo, new_sha])),
  );
  const listed = Object.entries(manifest.repos);
  if (
    revisions.at(-1)?.rev !== manifest.rev ||
    listed.length !== shas.size ||
    listed.some(([name, { sha }]) => shas.get(name) !== sha)
  ) {
    return 'the manifest in the release issue is not the one its trusted events record';
  }

  // No event says which repos changed, and a command gate asks only about those.
  for (const [name, { sha, status }] of listed) {
    if (status !== 'unchanged') continue;
    const found = config.repos.find((entry) => entry.name === name);
    if (!found) return `mishka.yml no longer lists "${name}"`;
    const { repo, target } = found;
    const range = { repo, base: target, head: sha };
    const { aheadBy } = await compareRefs(client, range, { files: false });
    if (aheadBy !== 0) return `the manifest calls "${name}" unchanged, and it is not`;
  }
  return undefined;
}

/** Stops a write from inside `recordGates`. */
class Refused extends Error {}

/**
 * Records the current environment's gates as the bot when they have all passed or been waived.
 * Command gates run only once every sign-off is in, and not when their pass is on record. A
 * second run writes nothing.
 */
export async function recordPassedGates(
  client: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  { at, bot, cwd, signal, runHook: run }: RecordPassedOptions,
): Promise<PassedGates> {
  const { repo, issue, manifest } = release;
  const environment = manifest.env;
  if (!config.environments.some(({ name }) => name === environment)) {
    const reason = `mishka.yml does not list the environment "${environment}"`;
    return { environment, outcome: 'refused', reason };
  }

  try {
    const checker = gateChecker(client, config, release, {
      at,
      actor: bot,
      bot,
      ...(cwd !== undefined && { cwd }),
      ...(signal && { signal }),
      ...(run && { runHook: run }),
    });
    // Read now: the release may have come from a list that is behind the edit.
    const current = await getIssue(client, { repo, number: issue.number });
    unchangedManifest(current, release);

    // First without running anything, so that a half-ticked issue runs no hook.
    const known = await checker.evaluate(environment, current.body, notChecked);
    signal?.throwIfAborted();
    if (known.gates.some(({ type, status }) => type === 'signoff' && status === 'open')) {
      return { environment, outcome: 'open' };
    }
    const unrecorded = known.events.some(({ type }) => type === 'gate.passed');
    if (!unrecorded && known.gates.every(({ status }) => status !== 'open')) {
      return { environment, outcome: 'none' };
    }

    const refuse = async (fresh: Issue) => {
      if (fresh.state === 'closed') throw new Refused('the release issue is closed');
      const reason = await distrusted(client, config, release, trustFrom(config, { bot }));
      if (reason !== undefined) throw new Refused(reason);
      signal?.throwIfAborted();
    };
    const { events } = await recordGates(client, config, release, checker, {
      environment,
      at,
      actor: bot,
      refuse,
      ...(signal && { signal }),
    });
    return { environment, outcome: 'recorded', events };
  } catch (error) {
    if (error instanceof GatesOpenError) return { environment, outcome: 'open' };
    if (error instanceof Refused || error instanceof ReleaseUsageError) {
      return { environment, outcome: 'refused', reason: error.message };
    }
    throw error;
  }
}
