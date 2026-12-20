/** Waiving a gate: a release owner's recorded decision, with a reason, to go on without it. */
import type { CentralConfig } from '../config/schema/v1.js';
import { evaluateGates } from '../gates/evaluate.js';
import { resolveTeamMembers } from '../gates/teams.js';
import { gatesFor } from '../gates/model.js';
import type { GitHubClient } from '../github/client.js';
import { redact } from '../prechecks/redact.js';
import {
  AuditEventV1,
  isOwner,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import type { OpenRelease } from './find.js';
import { largest } from './fit.js';
import { updateIssueGuarded } from './guard.js';
import {
  notChecked,
  readRecord,
  ReleaseUsageError,
  unchangedManifest,
  writeGates,
} from './record.js';

/** A reason is a sentence or two; it goes into the issue body and an event. */
const MAX_REASON = 1000;

export interface WaiveOptions {
  /** The gate's ID. */
  gate: string;
  reason: string;
  /** Defaults to the environment the release is in. */
  environment?: string;
  /** The event's time. */
  at: string;
  /** Login of who is waiving, who must be a release owner. */
  actor: string;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface WaivedGate {
  version: string;
  gate: string;
  environment: string;
  reason: string;
  actor: string;
  issue: { number: number; url: string };
  ignored: IgnoredComment[];
}

/**
 * Records `gate.waived` and shows the waiver in the environment's gates section.
 *
 * @throws ReleaseUsageError when the actor is not a release owner, the reason is blank, the
 * gate is unknown, or it has already passed or been waived; nothing is written.
 */
export async function waiveGate(
  client: GitHubClient,
  config: Pick<CentralConfig, 'environments' | 'release'>,
  release: OpenRelease,
  { gate, reason: given, environment: named, at, actor, bot }: WaiveOptions,
): Promise<WaivedGate> {
  const { repo, issue, manifest, version } = release;
  const environment = named ?? manifest.env;
  const trust = trustFrom(config, bot === undefined ? {} : { bot });

  if (!isOwner(actor, trust)) {
    throw new ReleaseUsageError(`@${actor} is not a release owner, so cannot waive a gate.`);
  }
  const reason = redact(given.trim());
  if (!reason) throw new ReleaseUsageError('A waiver needs a reason.');
  if (reason.length > MAX_REASON) {
    throw new ReleaseUsageError(`The reason is longer than ${MAX_REASON} characters.`);
  }

  const names = config.environments.map(({ name }) => name);
  if (!names.includes(environment)) {
    throw new ReleaseUsageError(
      `Unknown environment "${environment}". mishka.yml lists: ${names.join(', ')}.`,
    );
  }
  const ids = gatesFor(config, environment).map(({ id }) => id);
  if (!ids.includes(gate)) {
    const known = ids.length ? `Its gates: ${ids.join(', ')}.` : 'It has no gates.';
    throw new ReleaseUsageError(`${environment} has no gate "${gate}". ${known}`);
  }

  const event = AuditEventV1.parse({
    v: 1,
    type: 'gate.waived',
    gate,
    environment,
    reason,
    at,
    actor,
  });
  const ref = { repo, number: issue.number };
  let ignored: IgnoredComment[] = [];

  await updateIssueGuarded(client, ref, async (current) => {
    unchangedManifest(current, release);
    const record = await readRecord(client, ref, trust);
    ignored = record.ignored;
    const { gates } = await evaluateGates({
      config,
      environment,
      manifest,
      body: current.body,
      events: record.events,
      trust,
      tickerOf: record.tickerOf,
      teamMembers: await resolveTeamMembers(client, {
        config,
        environment,
        manifest,
        body: current.body,
        tickerOf: record.tickerOf,
      }),
      runCommandGate: notChecked,
      at,
    });
    const state = gates.find(({ id }) => id === gate)!;
    if (state.status !== 'open') {
      const how = state.status === 'waived' ? 'has already been waived' : 'has already passed';
      throw new ReleaseUsageError(`Gate "${gate}" ${how} in ${environment}.`);
    }

    const after = gates.map((other) =>
      other.id === gate ? { ...other, status: 'waived' as const, summary: reason } : other,
    );
    let lost: AuditEvent | undefined;
    const body = largest(MAX_REASON, (limit) => {
      const section = writeGates(current.body, {
        config,
        manifest,
        environment,
        gates: after,
        limit,
        at,
        actor,
      });
      lost = section.event;
      return section.body;
    });
    return { body, events: [event, ...(lost ? [lost] : [])] };
  });

  return {
    version,
    gate,
    environment,
    reason,
    actor,
    issue: { number: issue.number, url: issue.url },
    ignored,
  };
}
