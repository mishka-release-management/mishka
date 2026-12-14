/**
 * Runs one repo's command prechecks on its frozen SHA. Opening a release and refreshing a moved
 * repo both go through here, so that a hook is told and recorded the same way.
 */
import type { ResolvedRepo } from '../config/loader.js';
import { compareRefs } from '../github/adapters/compare.js';
import type { GitHubClient } from '../github/client.js';
import { worded } from '../render/inline.js';
import type { AuditEvent } from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import type { PrecheckItem } from './builtin/check.js';
import type { HookInput } from './contract.js';
import { hookEvent, runHook, type HookOutcome } from './hooks.js';
import { redact } from './redact.js';

export interface RunRepoHooksOptions {
  /** As the hook contract has it. */
  release: HookInput['release'];
  /** Where the repo's SHA, the environment and the revision come from. */
  manifest: Manifest;
  /** The events' time. */
  at: string;
  /** Login of who triggered the run. */
  actor?: string | undefined;
  /** Aborting stops a running hook and whatever has not started. */
  signal?: AbortSignal | undefined;
  /** Where hooks run. Defaults to `process.cwd()`. */
  cwd?: string | undefined;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook | undefined;
}

export interface RepoHooks {
  /** Lines of the Prechecks issue, one per hook in config order. */
  items: PrecheckItem[];
  /** Their `precheck.result` events, in the same order. */
  events: AuditEvent[];
}

const slug = (label: string) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'hook';

/** A hook's outcome as a line of the Prechecks issue. */
function hookItem(id: string, outcome: HookOutcome): PrecheckItem {
  const summary = redact(outcome.summary);
  const url = outcome.links?.find((link) => link.startsWith('https://'));
  return {
    check: `hook:${id}`,
    label: outcome.label,
    status: outcome.status,
    ...worded((theirs) => theirs(summary)),
    // A different answer unticks the box.
    ...(outcome.status === 'manual' && {
      fact: JSON.stringify([summary, outcome.details ?? '']),
    }),
    ...(url !== undefined && { url }),
  };
}

/**
 * Runs the repo's hooks in order. A repo without any costs no call. The caller decides whether
 * the repo is one to run them for.
 *
 * @throws GitHubApiError when the comparison cannot be read.
 * @throws the signal's reason when it is aborted: a stopped hook is not a result.
 */
export async function runRepoHooks(
  client: GitHubClient,
  repo: ResolvedRepo,
  { release, manifest, at, actor, signal, cwd, runHook: run = runHook }: RunRepoHooksOptions,
): Promise<RepoHooks> {
  const items: PrecheckItem[] = [];
  const events: AuditEvent[] = [];
  if (!repo.prechecks?.length) return { items, events };

  const { sha } = manifest.repos[repo.name]!;
  const comparison = await compareRefs(client, { repo: repo.repo, base: repo.target, head: sha });
  const input: HookInput = {
    contract: 1,
    release,
    stage: 'precheck',
    environment: manifest.env,
    repo: { name: repo.name, full_name: repo.repo },
    base: comparison.mergeBase,
    head: sha,
    manifest_rev: manifest.rev,
    changed_files: comparison.files.map(({ path }) => path),
  };
  const ids = new Set<string>();
  for (const hook of repo.prechecks) {
    const outcome = await run(hook, input, {
      ...(cwd !== undefined && { cwd }),
      ...(signal && { signal }),
    });
    // A stopped hook is not a result: running again runs it again.
    signal?.throwIfAborted();
    let id = slug(hook.label);
    for (let n = 2; ids.has(id); n += 1) id = `${slug(hook.label)}-${n}`;
    ids.add(id);
    items.push(hookItem(id, outcome));
    events.push(hookEvent(outcome, { repo: repo.name, at, actor }));
  }
  return { items, events };
}
