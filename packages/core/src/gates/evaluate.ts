/**
 * Whether each of an environment's gates has passed, worked out from the release record alone,
 * so that the CLI, the App and the protection rule agree. Nothing here writes: the caller
 * renders the result and posts the events.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import type { HookResult } from '../prechecks/contract.js';
import { fingerprintOf } from '../render/render.js';
import { readSection } from '../render/sections.js';
import {
  AuditEventV1,
  isOwner,
  isTrusted,
  normalizeLogin,
  type AuditEvent,
  type EventTrust,
  type PostedEvent,
} from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import { isTicked, type TickerOf } from './attribution.js';
import type { TeamMembers } from './teams.js';
import {
  gatesFor,
  gatesSectionId,
  signoffFact,
  signoffItemId,
  type CommandGate,
  type Gate,
  type SignoffGate,
} from './model.js';

export interface GateState {
  id: string;
  type: Gate['type'];
  status: 'passed' | 'waived' | 'open';
  /** The hook's summary, the waiver's reason, or who signed off or why that does not count. */
  summary?: string;
}

export interface EvaluateGatesOptions {
  config: Pick<CentralConfig, 'environments'>;
  environment: string;
  manifest: Manifest;
  /** The release issue body. */
  body: string;
  /** The release issue's events with their comment authors, in posting order. */
  events: readonly PostedEvent[];
  /** Who is believed. An event by anyone else counts for nothing. */
  trust: EventTrust;
  tickerOf: TickerOf;
  /**
   * Whether the person who ticked a sign-off is on a team that approves it, as looked up by
   * `resolveTeamMembers`. Without it, no team approver counts.
   */
  teamMembers?: TeamMembers;
  /** Runs a command gate's hook, such as `runHook` with `stage: "gate"`. */
  runCommandGate: (gate: CommandGate) => Promise<HookResult>;
  at: string;
}

type Verdict = Pick<GateState, 'status' | 'summary'> & {
  /** Set when the gate passed just now or earlier, for the `gate.passed` record. */
  passed?: { reason: string; actor?: string };
};

/**
 * The events of the manifest's revision: those after the latest `manifest.revised`. When that
 * event and the manifest disagree on the revision, one was written without the other, and no
 * event can be trusted to be about these SHAs.
 */
function currentEvents(
  events: readonly PostedEvent[],
  manifest: Manifest,
  trust: EventTrust,
): PostedEvent[] {
  const index = events.findLastIndex(
    ({ event, author }) => event.type === 'manifest.revised' && isTrusted(author, trust),
  );
  const revised = events[index]?.event;
  const rev = revised?.type === 'manifest.revised' ? revised.rev : 1;
  return rev === manifest.rev ? events.slice(index + 1) : [];
}

/** Only owners waive: by posting the waiver, or as the actor the bot posted it for. */
function ownerWaived({ event, author }: PostedEvent, trust: EventTrust): boolean {
  if (isOwner(author, trust)) return true;
  return isTrusted(author, trust) && event.actor !== undefined && isOwner(event.actor, trust);
}

function refusedWaiver({ event, author }: PostedEvent, trust: EventTrust): string {
  // The bot posts on someone's behalf, so name the person rather than the bot.
  const who = isTrusted(author, trust) ? event.actor : author;
  return `waiver${who ? ` by @${who}` : ''} ignored: not a release owner`;
}

export async function evaluateGates({
  config,
  environment,
  manifest,
  body,
  events,
  trust,
  tickerOf,
  teamMembers = () => undefined,
  runCommandGate,
  at,
}: EvaluateGatesOptions): Promise<{ gates: GateState[]; events: AuditEvent[] }> {
  const posted = currentEvents(events, manifest, trust);
  const current = posted.filter(({ author }) => isTrusted(author, trust)).map(({ event }) => event);
  const content = readSection(body, gatesSectionId(environment)) ?? '';
  const fingerprint = fingerprintOf(signoffFact(environment, manifest));
  const produced: AuditEvent[] = [];
  const record = (event: object) => produced.push(AuditEventV1.parse({ v: 1, ...event, at }));

  function signoff({ id, approvers }: SignoffGate): Verdict {
    const item = signoffItemId(environment, id);
    if (!isTicked(content, item, fingerprint)) return { status: 'open' };
    const by = tickerOf(item, fingerprint);
    if (by === undefined) {
      return { status: 'open', summary: 'ticked, but who ticked it is not recorded' };
    }
    if (approvers.some((approver) => normalizeLogin(approver) === normalizeLogin(by))) {
      const reason = `signed off by @${by}`;
      return { status: 'passed', summary: reason, passed: { reason, actor: by } };
    }

    // A team approver counts when the lookup says the person is on the team.
    const teams = approvers.filter((approver) => approver.includes('/'));
    const answers = teams.map((team) => ({ team, answer: teamMembers(team, by) }));
    const via = answers.find(({ answer }) => answer === 'member');
    if (via) {
      const team = `@${normalizeLogin(via.team)}`;
      const reason = `signed off by @${by}, of ${team}`;
      return { status: 'passed', summary: reason, passed: { reason, actor: by } };
    }

    const recorded = current.some(
      (event) =>
        event.type === 'signoff.ignored' &&
        event.environment === environment &&
        event.gate === id &&
        normalizeLogin(event.by) === normalizeLogin(by),
    );
    if (!recorded) record({ type: 'signoff.ignored', gate: id, environment, by });

    const notes = answers.map(({ team, answer }) => {
      const name = `@${normalizeLogin(team)}`;
      return answer === 'not-member'
        ? `not an active member of ${name}`
        : `${name} membership could not be read: the org "Members: read" permission is missing`;
    });
    const note = notes.length ? `; ${notes.join('; ')}` : '';
    return { status: 'open', summary: `ticked by ${by}, who is not an approver${note}` };
  }

  async function command(gate: CommandGate, earlier: string | undefined): Promise<Verdict> {
    if (earlier !== undefined) return { status: 'passed', summary: earlier };
    const { status, summary } = await runCommandGate(gate);
    return status === 'pass'
      ? { status: 'passed', summary, passed: { reason: summary } }
      : { status: 'open', summary };
  }

  const gates: GateState[] = [];
  for (const gate of gatesFor(config, environment)) {
    // Untrusted claims are looked at here too, to say why they do not count.
    const waivers = posted.filter(
      ({ event }) =>
        event.type === 'gate.waived' && event.environment === environment && event.gate === gate.id,
    );
    const waiver = waivers.find((claim) => ownerWaived(claim, trust))?.event;
    const passed = current.find(
      (event): event is Extract<AuditEvent, { type: 'gate.passed' }> =>
        event.type === 'gate.passed' && event.environment === environment && event.gate === gate.id,
    );

    let verdict: Verdict;
    if (waiver?.type === 'gate.waived') verdict = { status: 'waived', summary: waiver.reason };
    else if (gate.type === 'signoff') verdict = signoff(gate);
    else verdict = await command(gate, passed && (passed.reason ?? 'passed earlier'));

    const { status } = verdict;
    let { summary } = verdict;
    if (!waiver && waivers[0]) {
      const note = refusedWaiver(waivers[0], trust);
      summary = summary === undefined ? note : `${summary}; ${note}`;
    }
    gates.push({ id: gate.id, type: gate.type, status, ...(summary !== undefined && { summary }) });
    if (verdict.passed && !passed) {
      record({ type: 'gate.passed', gate: gate.id, environment, ...verdict.passed });
    }
  }
  return { gates, events: produced };
}
