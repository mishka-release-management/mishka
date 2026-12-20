/**
 * Whether a release allows a deploy job that a deployment protection rule holds (#58). The
 * decision is pure; `protectionRecord` reads what it is taken from. Nothing here writes.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { evaluateGates } from '../gates/evaluate.js';
import { resolveTeamMembers } from '../gates/teams.js';
import { gatesFor } from '../gates/model.js';
import type { GitHubClient } from '../github/client.js';
import { trustFrom, type AuditEvent } from '../state/events.js';
import type { OpenRelease } from './find.js';
import { notChecked, ownersOf, readRecord, type GateReport } from './record.js';

/** One environment's gates as the release record has them. */
export interface EnvironmentGates {
  name: string;
  gates: readonly Pick<GateReport, 'id' | 'type' | 'status' | 'owners'>[];
}

export interface RecordedRepo {
  sha: string;
  /**
   * Revision 1 recorded the repo with nothing to compare, and no later revision moved it. False
   * whenever the events don't show that.
   */
  unchanged: boolean;
}

export interface RecordedManifest {
  /** The revision of the latest `manifest.revised`. */
  rev: number;
  /** Keyed by the repo's `name` in `mishka.yml`. */
  repos: ReadonlyMap<string, RecordedRepo>;
}

export interface ProtectionRecord {
  /** Set when a trusted event says the release has ended, though its issue is still open. */
  ended?: 'closed' | 'cancelled';
  /**
   * The manifest as the trusted events have it. Unset without `release.opened` and a
   * `manifest.revised`.
   */
  recorded?: RecordedManifest | undefined;
  /** Every environment in `mishka.yml`. */
  gates: EnvironmentGates[];
}

export interface ProtectionRequest extends ProtectionRecord {
  /** The repo the deploy job is in, as `owner/name`. */
  repo: string;
  /** The GitHub environment the job targets. */
  environment: string;
  /** The deployment's commit. */
  sha: string;
}

export interface ProtectionDecision {
  /** `abstained`: the release does not change the repo, so it has no say. */
  state: 'approved' | 'rejected' | 'abstained';
  /** Why, in markdown that is safe to post. */
  comment: string;
}

/** Longer values than this are cut. */
const MAX_VALUE = 100;

/**
 * A value from the payload, the release issue or the config, as it may appear in a comment:
 * only characters that can neither start markdown, mention anyone, nor make a link.
 */
const plain = (value: string): string =>
  value
    .replace(/[^\p{L}\p{M}\p{N} ._+\-/]+/gu, ' ')
    .trim()
    .slice(0, MAX_VALUE);

const UNRECORDED = "the manifest in the release issue doesn't match its trusted record";

const FULL_SHA = /^[0-9a-f]{40}$/i;

/** The configured environment a GitHub environment name means, ignoring case. */
function environmentIndex(names: readonly string[], wanted: string): number {
  const exact = names.indexOf(wanted);
  if (exact !== -1) return exact;
  const lower = wanted.toLowerCase();
  const matches = names.flatMap((name, index) => (name.toLowerCase() === lower ? [index] : []));
  // Two environments that differ only in case: neither can be picked.
  return matches.length === 1 ? matches[0]! : -1;
}

/**
 * The gates of an environment that are neither passed nor waived, as lines. A gate that the
 * record says nothing about counts as open.
 */
function openGates(
  config: Pick<CentralConfig, 'environments'>,
  environment: string,
  gates: readonly EnvironmentGates[],
): string[] {
  const reported = gates.find(({ name }) => name === environment)?.gates ?? [];
  return gatesFor(config, environment).flatMap((gate) => {
    const status = reported.find(({ id }) => id === gate.id)?.status;
    if (status === 'passed' || status === 'waived') return [];
    // Without the `@`, so that a rejection notifies nobody.
    const owners = ownersOf(gate)
      .map((owner) => plain(owner.replace(/^@/, '')))
      .join(', ');
    return [`- ${plain(environment)}/${plain(gate.id)} (${gate.type}: ${owners})`];
  });
}

/**
 * Approves a deploy only of a changed repo's manifest SHA, as the trusted events record it, to
 * the release's current environment or an earlier one, once every gate of the environments
 * before the target has passed or been waived for the manifest's revision. A release that does
 * not change the repo abstains, when the events agree that it does not.
 */
export function protectionDecision(
  config: Pick<CentralConfig, 'environments' | 'repos'>,
  { version, manifest }: Pick<OpenRelease, 'version' | 'manifest'>,
  { repo, environment, sha, gates, ended, recorded }: ProtectionRequest,
): ProtectionDecision {
  const release = `release ${plain(version)}`;
  const rejected = (comment: string): ProtectionDecision => ({ state: 'rejected', comment });
  const abstained: ProtectionDecision = {
    state: 'abstained',
    comment: `${plain(repo) || 'this repo'} is not part of ${release}`,
  };

  const wanted = repo.toLowerCase();
  const listed = config.repos.flatMap((entry) =>
    entry.repo.toLowerCase() === wanted ? [entry.name] : [],
  );
  if (!listed.length) return abstained;

  // The issue body can be edited by hand, so it is believed only where the events agree: else
  // an edit could turn a release that changes the repo into one that abstains.
  if (recorded?.rev !== manifest.rev) return rejected(UNRECORDED);
  const shas: string[] = [];
  for (const name of listed) {
    const frozen = Object.hasOwn(manifest.repos, name) ? manifest.repos[name] : undefined;
    const known = recorded.repos.get(name);
    // Added to `mishka.yml` after the release opened.
    if (!frozen && !known) continue;
    if (
      !frozen ||
      !known ||
      frozen.sha !== known.sha ||
      (frozen.status === 'unchanged') !== known.unchanged
    ) {
      return rejected(UNRECORDED);
    }
    if (frozen.status === 'changed') shas.push(frozen.sha);
  }
  if (!shas.length) return abstained;

  if (ended) return rejected(`${release} was ${ended}`);

  const commit = FULL_SHA.test(sha) ? sha.toLowerCase() : undefined;
  if (commit === undefined || !shas.includes(commit)) {
    return rejected(`expected ${shas.join(' or ')}, got ${commit ?? 'no commit'}`);
  }

  const names = config.environments.map(({ name }) => name);
  const target = environmentIndex(names, environment);
  if (target === -1) return rejected(`mishka.yml has no environment ${plain(environment)}`);

  const current = names.indexOf(manifest.env);
  if (current === -1) {
    return rejected(`${release} is in ${plain(manifest.env)}, which mishka.yml does not list`);
  }
  if (target > current) {
    const open = openGates(config, manifest.env, gates);
    const why =
      `${release} is in ${plain(manifest.env)}; ` + `promote to ${plain(names[target]!)} first`;
    return rejected(open.length ? `${why}\n\nOpen gates:\n${open.join('\n')}` : why);
  }

  // Asked again here: a new manifest revision keeps the environment but no gate result.
  const open = names.slice(0, target).flatMap((name) => openGates(config, name, gates));
  if (open.length) {
    return rejected(
      `${release} has open gates before ${plain(names[target]!)} ` +
        `for manifest revision ${manifest.rev}\n\nOpen gates:\n${open.join('\n')}`,
    );
  }

  return { state: 'approved', comment: `${release}, ${plain(repo)} at ${commit.slice(0, 7)}` };
}

/**
 * Each repo as the revisions have it. A revision names the repos it moved, so the last to name
 * a repo gives its SHA. `release.opened` holds no SHAs, but revision 1 names every repo and
 * gives a compare link to the changed ones only.
 */
function recordedRepos(
  revisions: readonly Extract<AuditEvent, { type: 'manifest.revised' }>[],
): Map<string, RecordedRepo> {
  const repos = new Map<string, RecordedRepo>();
  for (const { rev, repos: named } of revisions) {
    for (const { repo, old_sha, new_sha, compare_url } of named) {
      const moved =
        compare_url !== undefined || (old_sha === null ? rev !== 1 : old_sha !== new_sha);
      // Only revision 1 can show a repo as unchanged, and any later move ends that.
      const unchanged = !moved && (repos.get(repo)?.unchanged ?? rev === 1);
      repos.set(repo, { sha: new_sha, unchanged });
    }
  }
  return repos;
}

/**
 * The manifest as trusted events have it. Undefined without `release.opened` and a
 * `manifest.revised`.
 */
export function recordedManifest(events: readonly AuditEvent[]): RecordedManifest | undefined {
  const revisions = events.flatMap((event) => (event.type === 'manifest.revised' ? [event] : []));
  const latest = revisions.at(-1);
  if (!latest || !events.some(({ type }) => type === 'release.opened')) return undefined;
  return { rev: latest.rev, repos: recordedRepos(revisions) };
}

/**
 * Reads what a decision is taken from: the gates of every environment, evaluated as `status`
 * evaluates them, from trusted events and ticks for the manifest's revision. No hook is run, so
 * a command gate has passed only when its pass is recorded.
 */
export async function protectionRecord(
  client: GitHubClient,
  config: Pick<CentralConfig, 'environments' | 'release'>,
  { repo, issue, manifest }: OpenRelease,
  /** `bot` is the App's bot login, in App mode. */
  options: { bot?: string } = {},
): Promise<ProtectionRecord> {
  const trust = trustFrom(config, options);
  const ref = { repo, number: issue.number };
  const { events, tickerOf } = await readRecord(client, ref, trust);
  const at = new Date().toISOString();

  const gates = await Promise.all(
    config.environments.map(async ({ name }): Promise<EnvironmentGates> => {
      // The events the evaluator proposes are dropped: nothing is posted from here.
      const evaluated = await evaluateGates({
        config,
        environment: name,
        manifest,
        body: issue.body,
        events,
        trust,
        tickerOf,
        teamMembers: await resolveTeamMembers(client, {
          config,
          environment: name,
          manifest,
          body: issue.body,
          tickerOf,
        }),
        runCommandGate: notChecked,
        at,
      });
      const owners = new Map(gatesFor(config, name).map((gate) => [gate.id, ownersOf(gate)]));
      return {
        name,
        gates: evaluated.gates.map((gate) => ({ ...gate, owners: owners.get(gate.id)! })),
      };
    }),
  );

  const ending = events.find(
    ({ event }) => event.type === 'release.closed' || event.type === 'release.cancelled',
  )?.event.type;
  const recorded = recordedManifest(events.map(({ event }) => event));

  return {
    gates,
    ...(recorded && { recorded }),
    ...(ending && { ended: ending === 'release.closed' ? 'closed' : 'cancelled' }),
  };
}
