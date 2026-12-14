/** What a built-in precheck is given and what it gives back. */
import type { ResolvedRepo } from '../../config/loader.js';
import type { Comparison } from '../../github/adapters/compare.js';
import type { GitHubClient } from '../../github/client.js';
import type { AuditEvent } from '../../state/events.js';

export interface PrecheckContext {
  client: GitHubClient;
  repo: ResolvedRepo;
  /** The frozen source SHA. */
  sha: string;
  /** compareRefs with base = repo.target and head = sha. */
  comparison: Comparison;
  /** The run's time, for the check's own events. */
  at: string;
  /** Login of who triggered the run, for the check's own events. */
  actor?: string;
}

export interface PrecheckItem {
  /** Stable, e.g. "commits"; part of the item ID and of precheck.result. */
  check: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'manual';
  summary: string;
  /** The summary as its section renders it, when text in it has to be marked: see `worded`. */
  markdown?: string;
  /** Required when status is "manual": the fact whose change unticks the box. */
  fact?: string;
  /** https only. */
  url?: string;
}

export interface PrecheckOutput {
  items: PrecheckItem[];
  /** Events beyond precheck.result, such as backmerge.required. */
  events?: AuditEvent[];
}

export interface BuiltinPrecheck {
  check: string;
  /** Whether it runs on a repo with no commits ahead. */
  runsWhenUnchanged: boolean;
  run(context: PrecheckContext): Promise<PrecheckOutput>;
}
