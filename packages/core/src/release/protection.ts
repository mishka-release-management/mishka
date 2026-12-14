/**
 * Whether a release allows a deploy job that a deployment protection rule holds (#58). The
 * decision is pure; `protectionRecord` reads what it is taken from. Nothing here writes.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { evaluateGates } from '../gates/evaluate.js';
import { gatesFor } from '../gates/model.js';
import type { GitHubClient } from '../github/client.js';
import { trustFrom } from '../state/events.js';
import type { OpenRelease } from './find.js';
import { notChecked, ownersOf, readRecord, type GateReport } from './record.js';

/** One environment's gates as the release record has them. */
export interface EnvironmentGates {
  name: string;
  gates: readonly Pick<GateReport, 'id' | 'type' | 'status' | 'owners'>[];
}

export interface ProtectionRecord {
  /** Set when a trusted event says the release has ended, though its issue is still open. */
  ended?: 'closed' | 'cancelled';
  /**
   * The manifest as the trusted events have it: the revision of the latest `manifest.revised`
   * and each repo's SHA. Unset without `release.opened` and a `manifest.revised`.
   */
  recorded?: { rev: number; shas: ReadonlyMap<string, string> } | undefined;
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
  state: 'approved' | 'rejected';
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
 * before the target has passed or been waived for the manifest's revision.
 */
export function protectionDecision(
  config: Pick<CentralConfig, 'environments' | 'repos'>,
  { version, manifest }: Pick<OpenRelease, 'version' | 'manifest'>,
  { repo, environment, sha, gates, ended, recorded }: ProtectionRequest,
): ProtectionDecision {
  const release = `release ${plain(version)}`;
  const rejected = (comment: string): ProtectionDecision => ({ state: 'rejected', comment });

  if (ended) return rejected(`${release} was ${ended}`);

  const wanted = repo.toLowerCase();
  const frozen = config.repos.flatMap((entry) => {
    if (entry.repo.toLowerCase() !== wanted || !Object.hasOwn(manifest.repos, entry.name)) {
      return [];
    }
    const { sha, status } = manifest.repos[entry.name]!;
    return status === 'changed' ? [{ name: entry.name, sha }] : [];
  });
  if (!frozen.length) return rejected(`${plain(repo) || 'this repo'} is not part of ${release}`);

  // The issue body can be edited by hand, so it is believed only where the events agree.
  if (
    recorded?.rev !== manifest.rev ||
    frozen.some(({ name, sha }) => recorded.shas.get(name) !== sha)
  ) {
    return rejected(UNRECORDED);
  }
  const shas = frozen.map((entry) => entry.sha);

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
  const revisions = events.flatMap(({ event }) =>
    event.type === 'manifest.revised' ? [event] : [],
  );
  const latest = revisions.at(-1);
  // Each revision names the repos it moved, so the last to name a repo gives its SHA.
  const recorded = latest &&
    events.some(({ event }) => event.type === 'release.opened') && {
      rev: latest.rev,
      shas: new Map(
        revisions.flatMap(({ repos }) => repos.map(({ repo, new_sha }) => [repo, new_sha])),
      ),
    };

  return {
    gates,
    ...(recorded && { recorded }),
    ...(ending && { ended: ending === 'release.closed' ? 'closed' : 'cancelled' }),
  };
}
