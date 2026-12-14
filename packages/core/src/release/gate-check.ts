/**
 * What `promote` and `close` share: asking an environment's gates, refusing while one is open,
 * and recording what they said.
 */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import { evaluateGates } from '../gates/evaluate.js';
import { resolveTeamMembers } from '../gates/teams.js';
import { gatesFor, type CommandGate } from '../gates/model.js';
import { compareRefs } from '../github/adapters/compare.js';
import type { Issue, IssueRef } from '../github/adapters/issues.js';
import { bindSignal, type GitHubClient } from '../github/client.js';
import type { HookInput, HookResult } from '../prechecks/contract.js';
import { runHook } from '../prechecks/hooks.js';
import { redact } from '../prechecks/redact.js';
import { trustFrom, type AuditEvent, type IgnoredComment } from '../state/events.js';
import type { OpenRelease } from './find.js';
import { largest } from './fit.js';
import { updateIssueGuarded } from './guard.js';
import {
  ownersOf,
  readRecord,
  ReleaseUsageError,
  unchangedManifest,
  writeGates,
  type GateReport,
} from './record.js';

/** Longer than this, a hook's summary is cut: it goes into the issue body and an event. */
export const MAX_SUMMARY = 500;

const gateLine = ({ id, type, owners, summary }: GateReport) =>
  `  ✗ ${id}  ${type}  owners: ${owners.join(', ')}` +
  (summary === undefined ? '' : `  (${summary.replace(/\s+/g, ' ')})`);

/** Gates of the current environment have neither passed nor been waived. */
export class GatesOpenError extends Error {
  override readonly name = 'GatesOpenError';
  /** The open gates only. */
  readonly gates: GateReport[];

  /** `to` is the environment a promotion was to, and is left out when closing. */
  constructor(from: string, to: string | undefined, gates: GateReport[]) {
    const count = gates.length === 1 ? '1 gate is' : `${gates.length} gates are`;
    const what = to === undefined ? 'close the release' : `promote to ${to}`;
    super([`Cannot ${what}: ${count} open in ${from}.`, ...gates.map(gateLine)].join('\n'));
    this.gates = gates;
  }
}

export interface GateCheckOptions {
  /** The events' time. */
  at: string;
  /** Login of who is moving or closing the release. */
  actor: string;
  /** Where command gates run. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Aborting stops a running gate hook; nothing more is checked or written. */
  signal?: AbortSignal;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook;
  /** The App's bot login, in App mode. */
  bot?: string;
}

/**
 * Runs a command gate. The hook contract is about one repo, so the hook runs once for each
 * changed repo, and the gate passes only when every run does.
 */
function commandGates(
  client: GitHubClient,
  config: ResolvedConfig,
  { issue, manifest, version }: OpenRelease,
  { cwd, signal, runHook: run = runHook }: GateCheckOptions,
) {
  const listed = Object.entries(manifest.repos).map(([name, { status }]) => {
    const found = config.repos.find((repo) => repo.name === name);
    // Skipping it would let a gate pass without having been asked about it.
    if (!found) {
      throw new ReleaseUsageError(
        `mishka.yml no longer lists "${name}", a repo of release ${version}.`,
      );
    }
    return { ...found, status };
  });
  const changed = listed.filter(({ status }) => status === 'changed');
  // With nothing changed the gate still has to be asked, about the first repo.
  const repos = changed.length ? changed : listed.slice(0, 1);
  if (!repos.length) throw new ReleaseUsageError(`Release ${version} lists no repo.`);

  const inputs = new Map<string, HookInput>();
  async function inputFor({ name, repo, target }: ResolvedRepo): Promise<HookInput> {
    let input = inputs.get(name);
    if (!input) {
      const { sha } = manifest.repos[name]!;
      const comparison = await compareRefs(client, { repo, base: target, head: sha });
      input = {
        contract: 1,
        release: {
          version,
          id: config.release.id.replaceAll('{version}', () => version),
          issue: issue.number,
        },
        stage: 'gate',
        environment: manifest.env,
        repo: { name, full_name: repo },
        base: comparison.mergeBase,
        head: sha,
        manifest_rev: manifest.rev,
        changed_files: comparison.files.map(({ path }) => path),
      };
      inputs.set(name, input);
    }
    return input;
  }

  async function check(gate: CommandGate): Promise<HookResult> {
    const results: { repo: string; status: HookResult['status']; summary: string }[] = [];
    for (const repo of repos) {
      signal?.throwIfAborted();
      const outcome = await run(gate, await inputFor(repo), {
        ...(cwd !== undefined && { cwd }),
        ...(signal && { signal }),
      });
      // A stopped hook is not a result.
      signal?.throwIfAborted();
      const summary = redact(outcome.summary);
      results.push({ repo: repo.name, status: outcome.status, summary });
      if (outcome.status !== 'pass') break;
    }
    const failed = results.find(({ status }) => status !== 'pass');
    const said = failed ? [failed] : results;
    const same = new Set(said.map(({ summary }) => summary)).size === 1;
    const summary =
      same && (!failed || repos.length === 1)
        ? said[0]!.summary
        : said.map(({ repo, summary }) => `${repo}: ${summary}`).join('; ');
    return {
      status: failed?.status ?? 'pass',
      summary: summary.length > MAX_SUMMARY ? `${summary.slice(0, MAX_SUMMARY)}… (cut)` : summary,
    };
  }

  // A result is kept: the change that asks for it can run again, and hooks are not rerun.
  const results = new Map<string, HookResult>();
  return async (gate: CommandGate) => {
    let result = results.get(gate.id);
    if (!result) results.set(gate.id, (result = await check(gate)));
    return result;
  };
}

/**
 * Asks the gates of the release's environments. A command gate's hook is run at most once, and
 * not at all when its pass is already recorded.
 */
export function gateChecker(
  unbound: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: GateCheckOptions,
) {
  const { at, actor, signal, bot } = options;
  const client = bindSignal(unbound, signal);
  const { repo, issue, manifest } = release;
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  const run = commandGates(client, config, release, options);
  /** As of the last evaluation. */
  const ignored: IgnoredComment[] = [];

  async function evaluate(environment: string, body: string, runCommandGate: typeof run) {
    const record = await readRecord(client, ref, trust);
    ignored.splice(0, ignored.length, ...record.ignored);
    const evaluated = await evaluateGates({
      config,
      environment,
      manifest,
      body,
      events: record.events,
      trust,
      tickerOf: record.tickerOf,
      teamMembers: await resolveTeamMembers(client, {
        config,
        environment,
        manifest,
        body,
        tickerOf: record.tickerOf,
      }),
      runCommandGate,
      at,
    });
    const owners = new Map(gatesFor(config, environment).map((g) => [g.id, ownersOf(g)]));
    return {
      gates: evaluated.gates.map((gate): GateReport => ({ ...gate, owners: owners.get(gate.id)! })),
      events: evaluated.events.map((event) =>
        event.type === 'gate.passed' && event.actor === undefined ? { ...event, actor } : event,
      ),
    };
  }

  /**
   * The environment's gates, all passed or waived, running command gates.
   *
   * @throws GatesOpenError when one is open.
   */
  async function passed(environment: string, body: string, to?: string) {
    const evaluated = await evaluate(environment, body, run);
    signal?.throwIfAborted();
    const open = evaluated.gates.filter(({ status }) => status === 'open');
    if (open.length) throw new GatesOpenError(environment, to, open);
    return evaluated;
  }

  return { evaluate, passed, ignored };
}

/**
 * Writes what the environment's gates said to the release issue and posts the events, unless a
 * gate is open by then or the manifest changed.
 */
export async function recordGates(
  client: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  checker: ReturnType<typeof gateChecker>,
  {
    environment,
    to,
    at,
    actor,
    signal,
    refuse,
  }: {
    environment: string;
    to?: string;
    at: string;
    actor: string;
    /** Once aborted, the body is not written. */
    signal?: AbortSignal;
    /** Asked about each fresh read, before any gate; it throws to stop the write. */
    refuse?: (current: Issue) => Promise<void>;
  },
): Promise<{ gates: GateReport[]; events: AuditEvent[]; changed: boolean }> {
  const { repo, issue, manifest } = release;
  const ref: IssueRef = { repo, number: issue.number };
  let gates: GateReport[] = [];
  let changed = false;
  const change = async (body: Issue) => {
    unchangedManifest(body, release);
    await refuse?.(body);
    const evaluated = await checker.passed(environment, body.body, to);
    gates = evaluated.gates;
    let event: AuditEvent | undefined;
    const written = largest(MAX_SUMMARY, (limit) => {
      const section = writeGates(body.body, {
        config,
        manifest,
        environment,
        gates,
        limit,
        at,
        actor,
      });
      event = section.event;
      return section.body;
    });
    changed = written !== body.body;
    return { body: written, events: [...evaluated.events, ...(event ? [event] : [])] };
  };
  const { events } = await updateIssueGuarded(client, ref, change, { ...(signal && { signal }) });
  return { gates, events, changed: changed || events.length > 0 };
}
