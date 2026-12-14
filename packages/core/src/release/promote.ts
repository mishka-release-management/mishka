/**
 * Moving a release to its next environment. It happens only once every gate of the current one
 * has passed or been waived.
 *
 * The writes are ordered so that running it again after a failure finishes the job: the results
 * are recorded first, then the manifest moves, then the Deploy checklist unlocks. A release
 * therefore never stands in an environment without the record of why it may.
 */
import type { ResolvedConfig } from '../config/loader.js';
import { getIssue, listSubIssues, postComment, type Issue } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import type { runHook } from '../prechecks/hooks.js';
import { rerenderSection } from '../render/checkboxes.js';
import { buildDeployView } from '../render/deploy-checklist.js';
import { renderSections, sectionOrder } from '../render/render.js';
import { readSection } from '../render/sections.js';
import { renderEventComment, type AuditEvent, type IgnoredComment } from '../state/events.js';
import { writeManifest, type Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';
import { largest } from './fit.js';
import { gateChecker, MAX_SUMMARY, recordGates } from './gate-check.js';
import { UnpostedEventsError, updateIssueGuarded } from './guard.js';
import {
  notChecked,
  ReleaseUsageError,
  unchangedManifest,
  writeGates,
  type GateReport,
} from './record.js';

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
  const { to, at, actor } = options;
  const { repo, issue, manifest, version } = release;
  const ref = { repo, number: issue.number };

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
  const checker = gateChecker(client, config, release, options);
  const posted: AuditEvent[] = [];
  const { ignored, evaluate } = checker;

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
    // An unlocked checklist lists every repo; a locked one has no list. Its wording is not
    // compared: names in it are escaped, and an older release may hold them unescaped.
    const written = readSection(deploy.body, `deploy:${to}`);
    if (written !== null && /^- /m.test(written)) throw refusal;
    const { gates } = await evaluate(from, issue.body, notChecked);
    posted.push(...(await unlockDeploy(client, config, release, manifest, deploy, options)));
    return result(gates);
  }

  // 1. Record what the gates said, before anything moves.
  const recorded = await recordGates(client, config, release, checker, {
    environment: from,
    to,
    at,
    actor,
  });
  let { gates } = recorded;
  posted.push(...recorded.events);

  // 2. Move the manifest, and write the next environment's gates.
  const moved: Manifest = { ...manifest, env: to };
  const promoted = await updateIssueGuarded(client, ref, async (body) => {
    unchangedManifest(body, release);
    // Asked again of this body: a box may have been unticked since.
    const evaluated = await checker.passed(from, body.body, to);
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
