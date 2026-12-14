/**
 * Recording what was deployed. Every completed run of a repo's deploy workflow since the release
 * opened is recorded once, and the Deploy checklist is drawn from those records.
 *
 * It can run again at any time: a run already recorded is not recorded again. A box is ticked
 * only by the sync that records the successful run, so that one a person unticks stays so. The
 * checklist is therefore written before the events: a sync that stops partway leaves its runs
 * unrecorded, and the next one records them.
 */
import type { ResolvedConfig } from '../config/loader.js';
import { getIssue, listSubIssues, postComment } from '../github/adapters/issues.js';
import { listWorkflowRunsSince } from '../github/adapters/runs.js';
import { bindSignal, type GitHubClient } from '../github/client.js';
import { rerenderSection } from '../render/checkboxes.js';
import { buildDeployView, type DeployItemState } from '../render/deploy-checklist.js';
import { renderSections, sectionOrder } from '../render/render.js';
import {
  AuditEventV1,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import type { OpenRelease } from './find.js';
import { UnpostedEventsError, updateIssueGuarded } from './guard.js';
import { ReleaseUsageError, unchangedManifest } from './record.js';

type DeployRun = Extract<AuditEvent, { type: 'deploy.run' }>;
type ListedRun = Awaited<ReturnType<typeof listWorkflowRunsSince>>[number];

export interface SyncDeploysOptions {
  /** The events' time. */
  at: string;
  /** Login of who is syncing. Absent when no person asked, as for the App's webhook. */
  actor?: string;
  /** The App's bot login, in App mode. */
  bot?: string;
  /** Once aborted, nothing more is written and the sync rejects with the signal's reason. */
  signal?: AbortSignal;
}

export interface SyncedRun {
  repo: string;
  environment: string;
  runId: number;
  runUrl: string;
  sha: string;
  conclusion: string;
  /** The run was of a SHA other than the manifest's. */
  mismatch: boolean;
}

export interface SyncedDeploys {
  version: string;
  issue: { number: number; url: string };
  deploy: { number: number; url: string };
  /** The runs recorded by this sync, oldest first. */
  runs: SyncedRun[];
  /** The events posted by this sync. */
  events: AuditEvent[];
  /** Runs that could not be recorded, and why. */
  warnings: string[];
  ignored: IgnoredComment[];
}

/** A completed run that deployed to an environment the release has reached. */
interface Found {
  repo: string;
  environment: string;
  manifestSha: string;
  run: ListedRun;
}

const runKey = (repo: string, runId: number) => `${repo}:${runId}`;
const mismatchKey = (repo: string, environment: string, sha: string) =>
  JSON.stringify([repo, environment, sha]);

/**
 * A deploy run that has not completed. `environment` is null while no deployment says where it
 * goes, as during the jobs before the deploy job.
 */
export interface PendingRun {
  repo: string;
  environment: string | null;
  runUrl: string;
}

/** The environment as `mishka.yml` writes it: GitHub does not tell names apart by case. */
const configured = (config: ResolvedConfig, environment: string) =>
  config.environments.find(({ name }) => name.toLowerCase() === environment.toLowerCase())?.name;

/**
 * The completed deploy runs since `since` that can be placed in one of `environments`, oldest
 * first, a warning for each completed run that cannot, and the runs still going.
 */
async function findRuns(
  client: GitHubClient,
  config: ResolvedConfig,
  { manifest, version }: OpenRelease,
  { since, environments }: { since: string; environments: string[] },
): Promise<{ found: Found[]; warnings: string[]; pending: PendingRun[] }> {
  const found: Found[] = [];
  const pending: PendingRun[] = [];
  const warnings: string[] = [];

  for (const { name, repo, deploy } of config.repos) {
    if (!deploy) continue;
    const released = manifest.repos[name];
    if (!released) {
      warnings.push(`${name}: not in the manifest of release ${version}; its runs are skipped`);
      continue;
    }
    const runs = await listWorkflowRunsSince(client, { repo, workflow: deploy.workflow, since });
    for (const run of runs) {
      if (run.status !== 'completed') {
        const goes = run.environment;
        const environment = goes === null ? null : (configured(config, goes) ?? goes);
        pending.push({ repo: name, environment, runUrl: run.url });
        continue;
      }
      const where = `${name}: run ${run.id}`;
      if (run.environment === null) {
        warnings.push(
          `${where} has no deployment environment; set \`environment:\` on its deploy job ` +
            `(${run.url})`,
        );
        continue;
      }
      const known = configured(config, run.environment);
      if (known === undefined || !environments.includes(known)) {
        const why =
          known === undefined ? 'mishka.yml does not list' : 'the release has not reached';
        warnings.push(
          `${where} deployed to "${run.environment}", which ${why}; not recorded (${run.url})`,
        );
        continue;
      }
      found.push({ repo: name, environment: known, manifestSha: released.sha, run });
    }
  }

  found.sort((a, b) => a.run.updatedAt.localeCompare(b.run.updatedAt) || a.run.id - b.run.id);
  return { found, warnings, pending };
}

/**
 * The events that record the runs not recorded yet. A run that was re-run is recorded again
 * when it concluded differently.
 */
function newEvents(
  found: Found[],
  recorded: AuditEvent[],
  { at, actor }: SyncDeploysOptions,
): { events: AuditEvent[]; runs: SyncedRun[] } {
  const conclusions = new Map<string, string>();
  const mismatches = new Set<string>();
  for (const event of recorded) {
    if (event.type === 'deploy.run') {
      conclusions.set(runKey(event.repo, event.run_id), event.conclusion);
    } else if (event.type === 'deploy.mismatch') {
      mismatches.add(mismatchKey(event.repo, event.environment, event.deployed_sha));
    }
  }

  const events: AuditEvent[] = [];
  const runs: SyncedRun[] = [];
  const who = actor === undefined ? {} : { actor };
  for (const { repo, environment, manifestSha, run } of found) {
    const conclusion = run.conclusion ?? 'unknown';
    if (conclusions.get(runKey(repo, run.id)) === conclusion) continue;
    conclusions.set(runKey(repo, run.id), conclusion);

    const mismatch = run.headSha !== manifestSha;
    const key = mismatchKey(repo, environment, run.headSha);
    // Ahead of the run's own event: if posting stops between the two, the run is not yet
    // recorded, so the next sync comes back to it and the mismatch is not lost.
    if (mismatch && !mismatches.has(key)) {
      mismatches.add(key);
      events.push(
        AuditEventV1.parse({
          v: 1,
          type: 'deploy.mismatch',
          repo,
          environment,
          deployed_sha: run.headSha,
          manifest_sha: manifestSha,
          at,
          ...who,
        }),
      );
    }
    events.push(
      AuditEventV1.parse({
        v: 1,
        type: 'deploy.run',
        repo,
        environment,
        run_id: run.id,
        run_url: run.url,
        sha: run.headSha,
        conclusion,
        at,
        ...who,
      }),
    );
    runs.push({
      repo,
      environment,
      runId: run.id,
      runUrl: run.url,
      sha: run.headSha,
      conclusion,
      mismatch,
    });
  }
  return { events, runs };
}

/**
 * The last record of each run, in the order the runs finished, which is not the order they were
 * recorded in when a long run outlasts a later one. For a run that is not listed as completed
 * now, such as one being run again, when it was recorded stands in.
 */
function inFinishOrder(recorded: AuditEvent[], found: Found[]): DeployRun[] {
  const latest = new Map<string, DeployRun>();
  for (const event of recorded) {
    if (event.type === 'deploy.run') latest.set(runKey(event.repo, event.run_id), event);
  }
  const finished = new Map(found.map(({ repo, run }) => [runKey(repo, run.id), run.updatedAt]));
  const when = ([key, event]: [string, DeployRun]) => Date.parse(finished.get(key) ?? event.at);
  return [...latest].sort((a, b) => when(a) - when(b)).map(([, event]) => event);
}

/**
 * What this sync shows on each Deploy item. It is ticked when a run recorded just now deployed
 * the manifest SHA successfully. It is warned about from a run of another SHA until a later run
 * of the manifest SHA succeeds: a failed one leaves the other SHA deployed.
 */
function itemStates(
  recorded: AuditEvent[],
  { manifest }: OpenRelease,
  found: Found[],
  newRuns: SyncedRun[],
): Map<string, DeployItemState> {
  const warnings = new Map<string, string>();
  for (const { repo, environment, sha, conclusion } of inFinishOrder(recorded, found)) {
    const released = manifest.repos[repo]?.sha;
    if (released === undefined) continue;
    const id = `deploy:${environment}:${repo}`;
    if (sha !== released) {
      warnings.set(id, `Deployed \`${sha.slice(0, 7)}\`, not the manifest SHA`);
    } else if (conclusion === 'success') warnings.delete(id);
  }

  const states = new Map<string, DeployItemState>();
  for (const [id, warning] of warnings) states.set(id, { warning });
  for (const { repo, environment, conclusion, mismatch } of newRuns) {
    if (mismatch || conclusion !== 'success') continue;
    const id = `deploy:${environment}:${repo}`;
    states.set(id, { ...states.get(id), ticked: true });
  }
  return states;
}

/**
 * The Deploy sub-issue's body with every reached environment's section rendered from the
 * manifest and the recorded runs, keeping ticks. `found` and `runs` are what a sync has just
 * read; only a run in `runs` ticks a box. `lost` holds the `checklist.changed` events.
 */
export function writeDeployChecklist(
  body: string,
  config: ResolvedConfig,
  release: OpenRelease,
  {
    recorded,
    found = [],
    runs = [],
    environments,
    at,
    actor,
  }: {
    recorded: AuditEvent[];
    found?: Found[];
    runs?: SyncedRun[];
    environments: string[];
    at: string;
    actor?: string;
  },
): { body: string; lost: AuditEvent[] } {
  const view = buildDeployView(
    config,
    release.manifest,
    itemStates(recorded, release, found, runs),
  );
  const order = sectionOrder('deploy', view);
  const reached = new Set(environments.map((name) => `deploy:${name}`));
  const lost: AuditEvent[] = [];
  let text = body;
  for (const { id, content } of renderSections('deploy', view).filter(({ id }) =>
    reached.has(id),
  )) {
    const written = rerenderSection(text, id, content, {
      order,
      at,
      ...(actor !== undefined && { actor }),
    });
    text = written.body;
    if (written.event) lost.push(written.event);
  }
  return { body: text, lost };
}

/**
 * Ticks and warns the Deploy checklist, records every completed deploy run since the release
 * opened as `deploy.run`, and posts a `deploy.mismatch` for a SHA outside the manifest.
 * Only environments the release has reached are looked at.
 *
 * @throws ReleaseUsageError when the release has no Deploy sub-issue or no `release.opened`
 * event, or its manifest changed while the runs were being read.
 * @throws UnpostedEventsError when the checklist was written but an event could not be posted.
 */
export async function syncDeploys(
  client: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: SyncDeploysOptions,
): Promise<SyncedDeploys> {
  return (await recordDeploys(client, config, release, options)).synced;
}

/**
 * `syncDeploys`, also returning every recorded run as it now stands, the last to finish last,
 * and the runs still going, for `close` to judge what is deployed.
 */
export async function recordDeploys(
  unbound: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: SyncDeploysOptions,
): Promise<{ synced: SyncedDeploys; deploys: DeployRun[]; pending: PendingRun[] }> {
  const { repo, issue, manifest, version } = release;
  const { at, actor, bot, signal } = options;
  const client = bindSignal(unbound, signal);
  const parent = { repo, number: issue.number };
  const resume = `run "mishka open ${version} --resume" first.`;

  const names = config.environments.map(({ name }) => name);
  const current = names.indexOf(manifest.env);
  if (current === -1) {
    throw new ReleaseUsageError(
      `Release ${version} is in "${manifest.env}", which mishka.yml does not list.`,
    );
  }
  const environments = names.slice(0, current + 1);

  const title = `Release ${version}: Deploy`;
  const deploy = (await listSubIssues(client, parent)).find((other) => other.title === title);
  if (!deploy) throw new ReleaseUsageError(`Release ${version} has no Deploy sub-issue; ${resume}`);

  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  const read = await readIssueEvents(client, parent, trust);
  const recorded = read.events.map(({ event }) => event);
  const opened = recorded.find((event) => event.type === 'release.opened');
  if (!opened) {
    throw new ReleaseUsageError(`Release ${version} has no release.opened event; ${resume}`);
  }

  const { found, warnings, pending } = await findRuns(client, config, release, {
    since: opened.at,
    environments,
  });
  const { events, runs } = newEvents(found, recorded, options);

  let lost: AuditEvent[] = [];
  await updateIssueGuarded(
    client,
    { repo, number: deploy.number },
    async (body) => {
      // What the runs were compared against must still be what the release says.
      unchangedManifest(await getIssue(client, parent), release);
      const written = writeDeployChecklist(body.body, config, release, {
        recorded: [...recorded, ...events],
        found,
        runs,
        environments,
        at,
        ...(actor !== undefined && { actor }),
      });
      lost = written.lost;
      return { body: written.body };
    },
    signal ? { signal } : {},
  );

  // Events live on the release issue, not on the sub-issue that was just written. A lost tick
  // goes first, as no later sync would find it again.
  const posted = [...lost, ...events];
  for (const [index, event] of posted.entries()) {
    signal?.throwIfAborted();
    try {
      await postComment(client, { ...parent, body: renderEventComment(event) });
    } catch (error) {
      throw new UnpostedEventsError(parent, posted.slice(index), (error as Error).message);
    }
  }

  const synced: SyncedDeploys = {
    version,
    issue: { number: issue.number, url: issue.url },
    deploy: { number: deploy.number, url: deploy.url },
    runs,
    events: posted,
    warnings,
    ignored: read.ignored,
  };
  return { synced, deploys: inFinishOrder([...recorded, ...events], found), pending };
}
