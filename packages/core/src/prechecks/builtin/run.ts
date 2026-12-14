/** Runs the built-in prechecks on one repo, and shapes the results for the Prechecks issue. */
import type { ResolvedRepo } from '../../config/loader.js';
import { compareRefs } from '../../github/adapters/compare.js';
import type { GitHubClient } from '../../github/client.js';
import type { PrechecksView } from '../../render/render.js';
import { AuditEventV1, type AuditEvent } from '../../state/events.js';
import type { BuiltinPrecheck, PrecheckItem, PrecheckOutput } from './check.js';
import { BUILTIN_PRECHECKS } from './index.js';

export interface RepoPrechecks {
  /** The repo's `name` in `mishka.yml`. */
  repo: string;
  status: 'changed' | 'unchanged';
  items: PrecheckItem[];
  /** To post on the release issue, in this order. */
  events: AuditEvent[];
}

export interface RunPrechecksOptions {
  /** The events' time. Defaults to now. */
  at?: string;
  /** Login of who triggered the run. */
  actor?: string;
}

/** GitHub tokens, and credentials written into a URL or an authorization header. */
const SECRETS =
  /\bgh[a-z]_[\w.-]+|\bgithub_pat_\w+|(?<=:\/\/)[^\s/@]+(?=@)|(?<=\b(?:bearer|token) )[\w.-]{16,}/gi;
const MAX_REASON = 300;

/** Why a check threw, fit to publish: it goes into the issue and the audit trail. */
function reason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // Redacted before cutting, so that no part of a token outlives the cut.
  const safe = message.replace(SECRETS, '[REDACTED]').replace(/\s+/g, ' ').trim();
  return safe.length > MAX_REASON ? `${safe.slice(0, MAX_REASON - 1)}…` : safe;
}

async function runCheck(
  check: BuiltinPrecheck,
  context: Parameters<BuiltinPrecheck['run']>[0],
): Promise<PrecheckOutput> {
  try {
    const output = await check.run(context);
    // A check that breaks its contract is a failed check, not a failed run.
    for (const { status, summary, fact } of output.items) {
      if (!/\S/.test(summary)) throw new Error('it returned an item with a blank summary');
      if (status === 'manual' && fact === undefined) {
        throw new Error('it returned a manual item with no fact');
      }
    }
    return { ...output, events: (output.events ?? []).map((event) => AuditEventV1.parse(event)) };
  } catch (error) {
    const summary = `Could not run: ${reason(error)}`;
    return { items: [{ check: check.check, label: check.check, status: 'fail', summary }] };
  }
}

/**
 * Compares the repo's target with the frozen `sha` once, then runs each check in order. A check
 * that throws is reported as failed and the rest still run.
 *
 * @throws GitHubApiError when the comparison cannot be read, since nothing can be checked.
 */
export async function runBuiltinPrechecks(
  client: GitHubClient,
  repo: ResolvedRepo,
  sha: string,
  checks: readonly BuiltinPrecheck[] = BUILTIN_PRECHECKS,
  { at = new Date().toISOString(), actor }: RunPrechecksOptions = {},
): Promise<RepoPrechecks> {
  const comparison = await compareRefs(client, { repo: repo.repo, base: repo.target, head: sha });
  const status = comparison.aheadBy === 0 ? 'unchanged' : 'changed';

  const items: PrecheckItem[] = [];
  const events: AuditEvent[] = [];
  for (const check of checks) {
    if (status === 'unchanged' && !check.runsWhenUnchanged) continue;
    const output = await runCheck(check, {
      client,
      repo,
      sha,
      comparison,
      at,
      ...(actor !== undefined && { actor }),
    });
    for (const item of output.items) {
      items.push(item);
      events.push(
        AuditEventV1.parse({
          v: 1,
          type: 'precheck.result',
          repo: repo.name,
          check: item.check,
          status: item.status,
          summary: item.summary,
          at,
          ...(actor !== undefined && { actor }),
        }),
      );
    }
    events.push(...(output.events ?? []));
  }
  return { repo: repo.name, status, items, events };
}

type ViewItem = PrechecksView['repos'][number]['items'][number];

function viewItem(repo: string, { check, label, status, summary, fact, url }: PrecheckItem) {
  const shared = { label, summary, ...(url !== undefined && { url }) };
  if (status !== 'manual') return { ...shared, status } satisfies ViewItem;
  // Without a fact a tick would outlive whatever it was given for.
  if (fact === undefined) throw new Error(`Manual precheck "${check}" of ${repo} has no fact`);
  return { ...shared, status, id: `precheck:${repo}:${check}`, fact } satisfies ViewItem;
}

/** The Prechecks issue's view, one section per repo in the order given. */
export function toPrechecksView(results: readonly RepoPrechecks[]): PrechecksView {
  return {
    repos: results.map(({ repo, items }) => ({
      name: repo,
      items: items.map((item) => viewItem(repo, item)),
    })),
  };
}
