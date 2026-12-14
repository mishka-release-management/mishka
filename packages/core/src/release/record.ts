/** What `status`, `promote` and `waive` share: the release record, and the gates drawn from it. */
import type { CentralConfig } from '../config/schema/v1.js';
import { tickersFromEditHistory, type TickerOf } from '../gates/attribution.js';
import type { GateState } from '../gates/evaluate.js';
import { gatesSectionId, type Gate } from '../gates/model.js';
import type { Issue, IssueRef } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { rerenderSection } from '../render/checkboxes.js';
import { buildGatesView } from '../render/gates.js';
import { renderSections } from '../render/render.js';
import { readIssueEvents, type AuditEvent, type EventTrust } from '../state/events.js';
import { parseManifest, serializeManifest, type Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';

/** An action the release's state or the caller does not allow. Nothing was wrong with GitHub. */
export class ReleaseUsageError extends Error {
  override readonly name = 'UsageError';
}

/** A gate's state with who it waits on. */
export interface GateReport extends GateState {
  /** A sign-off gate's approvers, or a command gate's label. */
  owners: string[];
}

export const ownersOf = (gate: Gate) =>
  gate.type === 'signoff'
    ? gate.approvers.map((approver) => `@${approver.replace(/^@/, '')}`)
    : [gate.label];

/** A command gate's runner for callers that only report what is recorded. */
export const notChecked = async () => ({ status: 'manual' as const, summary: 'not checked' });

/** The release issue's trusted events, and who ticked its boxes. */
export async function readRecord(client: GitHubClient, issue: IssueRef, trust: EventTrust) {
  const { events, ignored } = await readIssueEvents(client, issue, trust);
  const tickerOf: TickerOf = await tickersFromEditHistory(client, issue);
  return { events, ignored, tickerOf };
}

/**
 * The manifest of the release issue as just read, when it is still the one the command started
 * from: what was checked for other SHAs or another environment says nothing about this one.
 */
export function unchangedManifest(current: Issue, { repo, manifest, version }: OpenRelease) {
  const fresh = parseManifest(current.body, { repo, number: current.number });
  if (fresh && serializeManifest(fresh) === serializeManifest(manifest)) return fresh;
  const where = fresh ? ` (now in ${fresh.env}, manifest rev ${fresh.rev})` : '';
  throw new ReleaseUsageError(
    `Release ${version} changed while the command was running${where}; run it again.`,
  );
}

export interface WriteGatesOptions {
  config: Pick<CentralConfig, 'environments'>;
  manifest: Manifest;
  environment: string;
  gates: readonly GateState[];
  /** Longer summaries are cut to this many characters. */
  limit: number;
  at: string;
  actor?: string;
}

/**
 * The body with an environment's gates section rendered again, keeping ticks. A gate that is
 * still open shows as not checked: only what has passed or been waived is shown as a result.
 */
export function writeGates(
  body: string,
  { config, manifest, environment, gates, limit, at, actor }: WriteGatesOptions,
): { body: string; event?: AuditEvent } {
  const shown = gates
    .filter(({ status }) => status !== 'open')
    .map((gate) =>
      gate.summary !== undefined && gate.summary.length > limit
        ? { ...gate, summary: `${gate.summary.slice(0, limit)}… (cut)` }
        : gate,
    );
  const id = gatesSectionId(environment);
  const sections = renderSections('release', {
    version: '',
    releaseId: '',
    environments: [],
    subIssues: {},
    repos: [],
    gates: buildGatesView(config, manifest, new Map([[environment, shown]])),
  });
  const order = [
    'release:summary',
    'release:repos',
    ...config.environments.map(({ name }) => gatesSectionId(name)),
  ];
  const { content } = sections.find((section) => section.id === id)!;
  return rerenderSection(body, id, content, {
    order,
    at,
    ...(actor !== undefined && { actor }),
  });
}
