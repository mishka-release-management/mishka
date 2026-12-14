/**
 * Where a release stands, worked out from the release record. Read-only: nothing is written and
 * no hook runs. The document is a published format: change it with care.
 */
import { z } from 'zod';
import { publishedJsonSchemas } from '../config/json-schema.js';
import type { CentralConfig } from '../config/schema/v1.js';
import { tickersFromEditHistory } from '../gates/attribution.js';
import { evaluateGates } from '../gates/evaluate.js';
import { gatesFor, type Gate } from '../gates/model.js';
import type { GitHubClient } from '../github/client.js';
import { readIssueEvents, trustFrom, type IgnoredComment } from '../state/events.js';
import type { OpenRelease } from './find.js';

const text = z.string().min(1);

const gate = z.strictObject({
  id: text,
  type: z.enum(['signoff', 'command']),
  status: z.enum(['passed', 'waived', 'open']),
  summary: z.string().optional(),
  /** A sign-off gate's approvers, or a command gate's label. */
  owners: z.array(text),
});

export const ReleaseStatusV1 = z.strictObject({
  v: z.literal(1),
  version: text,
  issue: z.strictObject({
    number: z.number().int().positive(),
    url: z.url({ protocol: /^https?$/ }),
  }),
  /** The environment the release is currently in. */
  environment: text,
  /** The manifest revision. */
  rev: z.number().int().positive(),
  repos: z.array(
    z.strictObject({ name: text, sha: text, status: z.enum(['changed', 'unchanged']) }),
  ),
  environments: z.array(z.strictObject({ name: text, current: z.boolean(), gates: z.array(gate) })),
});

export type ReleaseStatus = z.infer<typeof ReleaseStatusV1>;

const ownersOf = (configured: Gate) =>
  configured.type === 'signoff'
    ? configured.approvers.map((approver) => `@${approver.replace(/^@/, '')}`)
    : [configured.label];

/** Status reports what is recorded; only `promote` runs command gates. */
const notChecked = async () => ({ status: 'manual' as const, summary: 'not checked' });

export async function releaseStatus(
  client: GitHubClient,
  config: Pick<CentralConfig, 'environments' | 'release'>,
  { repo, issue, manifest, version }: OpenRelease,
  /** `bot` is the App's bot login, in App mode. */
  options: { bot?: string } = {},
): Promise<{ status: ReleaseStatus; ignored: IgnoredComment[] }> {
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, options);
  const { events, ignored } = await readIssueEvents(client, ref, trust);
  const tickerOf = await tickersFromEditHistory(client, ref);
  const at = new Date().toISOString();

  const environments = await Promise.all(
    config.environments.map(async ({ name }) => {
      // The events the evaluator proposes are dropped: nothing is posted from here.
      const { gates } = await evaluateGates({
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
      const owners = new Map(gatesFor(config, name).map((item) => [item.id, ownersOf(item)]));
      return {
        name,
        current: name === manifest.env,
        gates: gates.map((state) => ({ ...state, owners: owners.get(state.id)! })),
      };
    }),
  );

  const status = ReleaseStatusV1.parse({
    v: 1,
    version,
    issue: { number: issue.number, url: issue.url },
    environment: manifest.env,
    rev: manifest.rev,
    repos: Object.entries(manifest.repos).map(([name, { sha, status }]) => ({ name, sha, status })),
    environments,
  });
  return { status, ignored };
}

/** The published status JSON Schema, keyed by file name under `schemas/`. */
export function releaseStatusJsonSchemas(): Record<string, string> {
  return publishedJsonSchemas({ 'status.schema.json': ReleaseStatusV1 });
}
