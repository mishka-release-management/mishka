/**
 * Moving a release to its next environment. It happens only once every gate of the current one
 * has passed or been waived.
 *
 * The writes are ordered so that running it again after a failure finishes the job: the results
 * are recorded first, then the manifest moves, then the Deploy checklist unlocks. A release
 * therefore never stands in an environment without the record of why it may.
 */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import { evaluateGates } from '../gates/evaluate.js';
import { gatesFor, type CommandGate } from '../gates/model.js';
import { compareRefs } from '../github/adapters/compare.js';
import { getIssue, listSubIssues, postComment, type Issue } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import type { HookInput, HookResult } from '../prechecks/contract.js';
import { runHook } from '../prechecks/hooks.js';
import { redact } from '../prechecks/redact.js';
import { rerenderSection } from '../render/checkboxes.js';
import { buildDeployView } from '../render/deploy-checklist.js';
import { renderSections, sectionOrder } from '../render/render.js';
import { readSection } from '../render/sections.js';
import {
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import { writeManifest, type Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';
import { largest } from './fit.js';
import { UnpostedEventsError, updateIssueGuarded } from './guard.js';
import {
  notChecked,
  ownersOf,
  readRecord,
  ReleaseUsageError,
  unchangedManifest,
  writeGates,
  type GateReport,
} from './record.js';

/** Longer than this, a hook's summary is cut: it goes into the issue body and an event. */
const MAX_SUMMARY = 500;

const gateLine = ({ id, type, owners, summary }: GateReport) =>
  `  ✗ ${id}  ${type}  owners: ${owners.join(', ')}` +
  (summary === undefined ? '' : `  (${summary.replace(/\s+/g, ' ')})`);

/** Gates of the current environment have neither passed nor been waived. */
export class GatesOpenError extends Error {
  override readonly name = 'GatesOpenError';
  /** The open gates only. */
  readonly gates: GateReport[];

  constructor(from: string, to: string, gates: GateReport[]) {
    const count = gates.length === 1 ? '1 gate is' : `${gates.length} gates are`;
    super(
      [`Cannot promote to ${to}: ${count} open in ${from}.`, ...gates.map(gateLine)].join('\n'),
    );
    this.gates = gates;
  }
}

export interface PromoteOptions {
  /** The environment to move to, which must be the one after the release's current one. */
  to: string;
  /** The events' time. */
  at: string;
  /** Login of who is promoting. */
  actor: string;
  /** Where command gates run. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Aborting stops a running gate hook; nothing more is checked or moved. */
  signal?: AbortSignal;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface PromotedRelease {
  version: string;
  from: string;
  to: string;
  issue: { number: number; url: string };
  deploy: { number: number; url: string };
  /** The gates of `from`, every one passed or waived. */
  gates: GateReport[];
  /** The events posted by this run. */
  events: AuditEvent[];
  ignored: IgnoredComment[];
}

/**
 * Runs a command gate. The hook contract is about one repo, so the hook runs once for each
 * changed repo, and the gate passes only when every run does.
 */
function commandGates(
  client: GitHubClient,
  config: ResolvedConfig,
  { issue, manifest, version }: OpenRelease,
  { cwd, signal, runHook: run = runHook }: PromoteOptions,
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

/** The environment's Deploy section as `manifest` has it. */
function deploySection(config: ResolvedConfig, manifest: Manifest, environment: string) {
  const view = buildDeployView(config, manifest);
  const id = `deploy:${environment}`;
  const { content } = renderSections('deploy', view).find((section) => section.id === id)!;
  return { id, content, order: sectionOrder('deploy', view) };
}

/** Renders the Deploy checklist of the environment the release has moved to. */
async function unlockDeploy(
  client: GitHubClient,
  config: ResolvedConfig,
  { repo, issue }: OpenRelease,
  manifest: Manifest,
  deploy: Issue,
  { at, actor }: PromoteOptions,
): Promise<AuditEvent[]> {
  const { id, content, order } = deploySection(config, manifest, manifest.env);
  let event: AuditEvent | undefined;
  await updateIssueGuarded(client, { repo, number: deploy.number }, (current) => {
    const written = rerenderSection(current.body, id, content, { order, at, actor });
    event = written.event;
    return { body: written.body };
  });
  if (!event) return [];
  // Events live on the release issue, not on the sub-issue that was just written.
  const parent = { repo, number: issue.number };
  try {
    await postComment(client, { ...parent, body: renderEventComment(event) });
  } catch (error) {
    throw new UnpostedEventsError(parent, [event], (error as Error).message);
  }
  return [event];
}

/**
 * Promotes the release to `to`. When the release is already there but its Deploy checklist is
 * still locked, because an earlier run stopped, only the checklist is written.
 *
 * @throws ReleaseUsageError when `to` is not the next environment.
 * @throws GatesOpenError when a gate is open; nothing is written.
 */
export async function promoteRelease(
  client: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: PromoteOptions,
): Promise<PromotedRelease> {
  const { to, at, actor, signal, bot } = options;
  const { repo, issue, manifest, version } = release;
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });

  const names = config.environments.map(({ name }) => name);
  const current = names.indexOf(manifest.env);
  if (current === -1) {
    throw new ReleaseUsageError(
      `Release ${version} is in "${manifest.env}", which mishka.yml does not list.`,
    );
  }
  const next = names[current + 1];
  const resuming = to === manifest.env && current > 0;
  const refusal = new ReleaseUsageError(
    next === undefined
      ? `Release ${version} is already in ${manifest.env}, the last environment.`
      : `Cannot promote to "${to}": release ${version} is in ${manifest.env}, ` +
          `and the next environment is ${next}.`,
  );
  if (!resuming && to !== next) throw refusal;

  const title = `Release ${version}: Deploy`;
  const sub = (await listSubIssues(client, ref)).find((other) => other.title === title);
  if (!sub) {
    throw new ReleaseUsageError(
      `Release ${version} has no Deploy sub-issue; run "mishka open ${version} --resume" first.`,
    );
  }
  const deploy = await getIssue(client, { repo, number: sub.number });

  const from = names[resuming ? current - 1 : current]!;
  const run = commandGates(client, config, release, options);
  const posted: AuditEvent[] = [];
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

  /** The current environment's gates, all passed or waived. */
  async function passedGates(body: string) {
    const evaluated = await evaluate(from, body, run);
    signal?.throwIfAborted();
    const open = evaluated.gates.filter(({ status }) => status === 'open');
    if (open.length) throw new GatesOpenError(from, to, open);
    return evaluated;
  }

  const result = (gates: GateReport[]): PromotedRelease => ({
    version,
    from,
    to,
    issue: { number: issue.number, url: issue.url },
    deploy: { number: deploy.number, url: deploy.url },
    gates,
    events: posted,
    ignored,
  });

  if (resuming) {
    const locked = deploySection(config, { ...manifest, env: from }, to);
    const written = readSection(deploy.body, locked.id)?.replaceAll('\r\n', '\n');
    if (written !== undefined && written !== locked.content) throw refusal;
    const { gates } = await evaluate(from, issue.body, notChecked);
    posted.push(...(await unlockDeploy(client, config, release, manifest, deploy, options)));
    return result(gates);
  }

  // 1. Record what the gates said, before anything moves.
  let gates: GateReport[] = [];
  const recorded = await updateIssueGuarded(client, ref, async (body) => {
    unchangedManifest(body, release);
    const evaluated = await passedGates(body.body);
    gates = evaluated.gates;
    let event: AuditEvent | undefined;
    const written = largest(MAX_SUMMARY, (limit) => {
      const section = writeGates(body.body, {
        config,
        manifest,
        environment: from,
        gates,
        limit,
        at,
        actor,
      });
      event = section.event;
      return section.body;
    });
    return { body: written, events: [...evaluated.events, ...(event ? [event] : [])] };
  });
  posted.push(...recorded.events);

  // 2. Move the manifest, and write the next environment's gates.
  const moved: Manifest = { ...manifest, env: to };
  const promoted = await updateIssueGuarded(client, ref, async (body) => {
    unchangedManifest(body, release);
    // Asked again of this body: a box may have been unticked since.
    const evaluated = await passedGates(body.body);
    gates = evaluated.gates;
    const upcoming = await evaluate(to, body.body, notChecked);
    let events: AuditEvent[] = [];
    const written = largest(MAX_SUMMARY, (limit) => {
      events = [];
      let text = writeManifest(body.body, moved, ref);
      for (const [environment, states] of [
        [from, gates],
        [to, upcoming.gates],
      ] as const) {
        const section = writeGates(text, {
          config,
          manifest,
          environment,
          gates: states,
          limit,
          at,
          actor,
        });
        text = section.body;
        if (section.event) events.push(section.event);
      }
      return text;
    });
    const fresh = evaluated.events.filter(
      (event) =>
        !posted.some(
          (earlier) =>
            earlier.type === event.type &&
            'gate' in earlier &&
            'gate' in event &&
            earlier.gate === event.gate,
        ),
    );
    return { body: written, events: [...fresh, ...events] };
  });
  posted.push(...promoted.events);

  // 3. Unlock the checklist.
  posted.push(...(await unlockDeploy(client, config, release, moved, deploy, options)));
  return result(gates);
}
