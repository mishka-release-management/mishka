/**
 * Whether each of an environment's gates has passed, worked out from the release record alone,
 * so that the CLI, the App and the protection rule agree. Nothing here writes: the caller
 * renders the result and posts the events.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import type { HookResult } from '../prechecks/contract.js';
import { fingerprintOf } from '../render/render.js';
import { readSection } from '../render/sections.js';
import { AuditEventV1, type AuditEvent } from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import { isTicked, type TickerOf } from './attribution.js';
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
  /**
   * The release issue's events, in posting order. They are believed as given: the caller
   * decides whose comments to read them from.
   */
  events: readonly AuditEvent[];
  tickerOf: TickerOf;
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
function currentEvents(events: readonly AuditEvent[], manifest: Manifest): AuditEvent[] {
  const index = events.findLastIndex((event) => event.type === 'manifest.revised');
  const revised = events[index];
  const rev = revised?.type === 'manifest.revised' ? revised.rev : 1;
  return rev === manifest.rev ? events.slice(index + 1) : [];
}

const login = (name: string) => name.replace(/^@/, '').toLowerCase();

export async function evaluateGates({
  config,
  environment,
  manifest,
  body,
  events,
  tickerOf,
  runCommandGate,
  at,
}: EvaluateGatesOptions): Promise<{ gates: GateState[]; events: AuditEvent[] }> {
  const current = currentEvents(events, manifest);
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
    if (approvers.some((approver) => login(approver) === login(by))) {
      const reason = `signed off by @${by}`;
      return { status: 'passed', summary: reason, passed: { reason, actor: by } };
    }

    const recorded = current.some(
      (event) =>
        event.type === 'signoff.ignored' &&
        event.environment === environment &&
        event.gate === id &&
        login(event.by) === login(by),
    );
    if (!recorded) record({ type: 'signoff.ignored', gate: id, environment, by });

    const teams = approvers.some((approver) => approver.includes('/'));
    const note = teams ? '; team approvers are not supported yet' : '';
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
    const own = current.filter(
      (event) =>
        (event.type === 'gate.passed' || event.type === 'gate.waived') &&
        event.environment === environment &&
        event.gate === gate.id,
    );
    const waiver = own.find((event) => event.type === 'gate.waived');
    const passed = own.find((event) => event.type === 'gate.passed');

    let verdict: Verdict;
    if (waiver) verdict = { status: 'waived', summary: waiver.reason };
    else if (gate.type === 'signoff') verdict = signoff(gate);
    else verdict = await command(gate, passed && (passed.reason ?? 'passed earlier'));

    const { status, summary } = verdict;
    gates.push({ id: gate.id, type: gate.type, status, ...(summary !== undefined && { summary }) });
    if (verdict.passed && !passed) {
      record({ type: 'gate.passed', gate: gate.id, environment, ...verdict.passed });
    }
  }
  return { gates, events: produced };
}
