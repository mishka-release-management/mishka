/**
 * Refreshing a release after fixes land on its source branches: a new manifest revision, then
 * everything that follows from it. Each step first looks at what is already written, so that
 * running it again writes nothing, and running it after a failure finishes the job.
 */
import type { ResolvedConfig } from '../config/loader.js';
import { evaluateGates, type GateState } from '../gates/evaluate.js';
import { gatesSectionId } from '../gates/model.js';
import { getIssue, listSubIssues } from '../github/adapters/issues.js';
import { bindSignal, type GitHubClient } from '../github/client.js';
import { sectionSha } from '../render/render.js';
import { readSection } from '../render/sections.js';
import {
  AuditEventV1,
  isOwner,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type EventTrust,
  type IgnoredComment,
} from '../state/events.js';
import { ManifestCorruptError, parseManifest, type Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';
import { largest } from './fit.js';
import { postEvents, updateIssueGuarded } from './guard.js';
import { notChecked, ReleaseUsageError, writeGates } from './record.js';
import { refreshMovedRepos, type RefreshReposOptions } from './refresh-repos.js';
import { reviseManifest } from './revise.js';
import { writeDeployChecklist } from './sync.js';
import { changedRepos, releaseTagName, tagRevision, type CreatedTag } from './tags.js';

/**
 * `actor` is who asked, and must be a release owner; an unattended run, such as one the App
 * starts on a push, names nobody.
 */
export type RefreshOptions = Omit<RefreshReposOptions, 'manifest' | 'moved'>;

export interface RefreshedRelease {
  version: string;
  issue: { number: number; url: string };
  /** The manifest revision the release is at. */
  rev: number;
  /** Repos whose source branch had moved, which this run recorded in a new revision. */
  moved: string[];
  /** Repos whose Prechecks and Testing sections this run wrote again. */
  refreshed: string[];
  /** Repos that moved again while being checked, and were left for another run. */
  superseded: string[];
  /** The release candidate tags this run created. */
  tags: CreatedTag[];
  /**
   * The events posted by this run, other than `tag.created` and a new revision's
   * `manifest.revised`. One that an earlier run could not post is included.
   */
  events: AuditEvent[];
  ignored: IgnoredComment[];
}

/** Summaries in a rerendered gates section are cut no shorter than a waiver's reason may be. */
const MAX_REASON = 1000;

/** The sub-issues a refresh writes. */
const PARTS = ['Prechecks', 'Testing', 'Deploy'] as const;

interface Context {
  client: GitHubClient;
  config: ResolvedConfig;
  release: OpenRelease;
  trust: EventTrust;
  options: RefreshOptions;
}

/** The manifest the release issue holds now. */
async function currentManifest({ client, release }: Context): Promise<Manifest> {
  const ref = { repo: release.repo, number: release.issue.number };
  const manifest = parseManifest((await getIssue(client, ref)).body, ref);
  if (!manifest) throw new ManifestCorruptError(ref, 'the block is missing');
  return manifest;
}

/**
 * Posts the `manifest.revised` of the manifest's revision when no trusted one records it, as
 * after a run that wrote the revision and could not post. Until then every gate event and waiver
 * is ignored. It is rebuilt from the record: a repo's old SHA is what the last recorded revision
 * to name it moved it to, and only repos that differ from that are listed. When revisions that
 * were never recorded undid one another and none differs, all are listed, as the event must name
 * a repo.
 */
async function repostRevision(
  { client, config, release, options }: Context,
  recorded: AuditEvent[],
): Promise<AuditEvent[]> {
  const { at, actor } = options;
  const { manifest } = release;
  const revisions = recorded.filter((event) => event.type === 'manifest.revised');
  // With none recorded, the gates take the release to be at revision 1.
  if (manifest.rev <= Math.max(1, ...revisions.map(({ rev }) => rev))) return [];

  const before = new Map<string, string>();
  for (const { repos } of revisions) {
    for (const { repo, new_sha } of repos) before.set(repo, new_sha);
  }
  const all = Object.entries(manifest.repos).map(([name, { sha }]) => {
    const old = before.get(name) ?? null;
    const fullName = config.repos.find((repo) => repo.name === name)?.repo;
    return {
      repo: name,
      old_sha: old,
      new_sha: sha,
      ...(old !== null &&
        old !== sha &&
        fullName !== undefined && {
          compare_url: `https://github.com/${fullName}/compare/${old}...${sha}`,
        }),
    };
  });
  const differing = all.filter(({ old_sha, new_sha }) => old_sha !== new_sha);

  const event = AuditEventV1.parse({
    v: 1,
    type: 'manifest.revised',
    rev: manifest.rev,
    repos: differing.length ? differing : all,
    at,
    ...(actor !== undefined && { actor }),
  });
  const ref = { repo: release.repo, number: release.issue.number };
  await postEvents(client, ref, [event], [renderEventComment(event)]);
  return [event];
}

/**
 * Renders every gates section the release issue has, and the current environment's, from the
 * manifest and the record: a sign-off given for earlier SHAs is unticked, and a command gate
 * that passed on them shows as not checked. No hook is run.
 */
async function rerenderGates({ client, config, release, trust, options }: Context) {
  const { at, actor } = options;
  const ref = { repo: release.repo, number: release.issue.number };
  const { events } = await updateIssueGuarded(client, ref, async (current) => {
    const manifest = parseManifest(current.body, ref);
    if (!manifest) throw new ManifestCorruptError(ref, 'the block is missing');
    const recorded = (await readIssueEvents(client, ref, trust)).events;

    const environments: { environment: string; gates: GateState[] }[] = [];
    for (const { name } of config.environments) {
      if (name !== manifest.env && readSection(current.body, gatesSectionId(name)) === null) {
        continue;
      }
      const { gates } = await evaluateGates({
        config,
        environment: name,
        manifest,
        body: current.body,
        events: recorded,
        trust,
        // Who ticked a box does not change how the section reads.
        tickerOf: () => undefined,
        runCommandGate: notChecked,
        at,
      });
      environments.push({ environment: name, gates });
    }

    let lost: AuditEvent[] = [];
    const body = largest(MAX_REASON, (limit) => {
      lost = [];
      return environments.reduce((text, { environment, gates }) => {
        const section = writeGates(text, {
          config,
          manifest,
          environment,
          gates,
          limit,
          at,
          ...(actor !== undefined && { actor }),
        });
        if (section.event) lost.push(section.event);
        return section.body;
      }, current.body);
    });
    return { body, events: lost };
  });
  return events;
}

/**
 * Renders the Deploy checklist of each environment the release has reached, so that a box ticked
 * for an earlier SHA does not stand. Runs not recorded yet are left to `sync`.
 */
async function rerenderDeploys(context: Context, deploy: number): Promise<AuditEvent[]> {
  const { client, config, release, trust, options } = context;
  const { at, actor } = options;
  const parent = { repo: release.repo, number: release.issue.number };
  let lost: AuditEvent[] = [];
  await updateIssueGuarded(client, { repo: release.repo, number: deploy }, async (current) => {
    const manifest = await currentManifest(context);
    const names = config.environments.map(({ name }) => name);
    const written = writeDeployChecklist(
      current.body,
      config,
      { ...release, manifest },
      {
        recorded: (await readIssueEvents(client, parent, trust)).events.map(({ event }) => event),
        environments: names.slice(0, names.indexOf(manifest.env) + 1),
        at,
        ...(actor !== undefined && { actor }),
      },
    );
    lost = written.lost;
    return { body: written.body };
  });
  // Events live on the release issue, not on the sub-issue that was just written.
  await postEvents(client, parent, lost, lost.map(renderEventComment));
  return lost;
}

/**
 * Tags the current revision as a release candidate when `rc_tags` is on, and records any such
 * tag that an earlier run made and could not record.
 */
async function tagCandidate(context: Context): Promise<CreatedTag[]> {
  const { client, config, release, trust, options } = context;
  if (!config.release.rc_tags) return [];
  const { at, actor } = options;
  const who = actor === undefined ? {} : { actor };
  const manifest = await currentManifest(context);
  const created = await tagRevision(client, config, release, manifest, { at, ...who });

  const ref = { repo: release.repo, number: release.issue.number };
  const recorded = (await readIssueEvents(client, ref, trust)).events;
  const tag = releaseTagName(config, release.version, manifest.rev);
  const missing: AuditEvent[] = changedRepos(config, manifest)
    .filter(
      ({ name, sha }) =>
        !recorded.some(
          ({ event }) =>
            event.type === 'tag.created' &&
            event.repo === name &&
            event.tag === tag &&
            event.sha === sha,
        ),
    )
    .map(({ name, sha }) => ({ v: 1, type: 'tag.created', repo: name, tag, sha, at, ...who }));
  await postEvents(client, ref, missing, missing.map(renderEventComment));
  return created;
}

/**
 * Posts the current revision's `manifest.revised` if an earlier run could not. Records the
 * source branches that moved as a new manifest revision. Then, for those and for any
 * repo whose sections are behind the manifest, runs the prechecks and lists the pull requests to
 * test again; renders the gates and Deploy checklists for the current SHAs; and tags the release
 * candidate. A second run right after writes nothing.
 *
 * Not looked at: a repo that did not move is not rechecked, even if its target branch did, and
 * deploy runs not recorded yet are left to `sync`.
 *
 * @throws ReleaseUsageError when the actor is not a release owner, the release is recorded as
 * closed or cancelled, or it was not fully opened; nothing is written.
 * @throws UnpostedEventsError when something was written but an event could not be posted.
 */
export async function refreshRelease(
  unbound: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: RefreshOptions,
): Promise<RefreshedRelease> {
  const { at, actor, signal, bot } = options;
  const client = bindSignal(unbound, signal);
  const { repo, issue, manifest, version } = release;
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  const context: Context = { client, config, release, trust, options };

  if (actor !== undefined && !isOwner(actor, trust)) {
    throw new ReleaseUsageError(`@${actor} is not a release owner, so cannot refresh a release.`);
  }
  if (!config.environments.some(({ name }) => name === manifest.env)) {
    throw new ReleaseUsageError(
      `Release ${version} is in "${manifest.env}", which mishka.yml does not list.`,
    );
  }

  // Everything a refresh needs is looked for before the revision is written.
  const resume = `run "mishka open ${version} --resume" first.`;
  const { events: read, ignored } = await readIssueEvents(client, ref, trust);
  const recorded = read.map(({ event }) => event);
  const ended = recorded.find(
    ({ type }) => type === 'release.closed' || type === 'release.cancelled',
  );
  if (ended) {
    const [how, command] =
      ended.type === 'release.closed' ? ['closed', 'close'] : ['cancelled', 'cancel'];
    throw new ReleaseUsageError(
      `Release ${version} was ${how}; run "mishka ${command}" again to close its issues.`,
    );
  }
  if (!recorded.some(({ type }) => type === 'release.opened')) {
    throw new ReleaseUsageError(`Release ${version} has no release.opened event; ${resume}`);
  }
  const subIssues = await listSubIssues(client, ref);
  const [prechecks, testing, deploy] = PARTS.map((name) => {
    const found = subIssues.find((sub) => sub.title === `Release ${version}: ${name}`);
    if (!found) {
      throw new ReleaseUsageError(`Release ${version} has no ${name} sub-issue; ${resume}`);
    }
    return found.number;
  }) as [number, number, number];

  signal?.throwIfAborted();
  // Before anything else: a new revision's event must not land ahead of a missing one.
  const reposted = await repostRevision(context, recorded);
  signal?.throwIfAborted();
  const revised = await reviseManifest(client, config, release, {
    at,
    ...(actor !== undefined && { actor }),
  });

  // A run that failed after its revision reports nothing as moved, so the sections are asked.
  const [prechecksBody, testingBody] = [
    (await getIssue(client, { repo, number: prechecks })).body,
    (await getIssue(client, { repo, number: testing })).body,
  ];
  const stale = config.repos
    .map(({ name }) => name)
    .filter((name) => {
      const { sha } = revised.manifest.repos[name]!;
      const behind = (body: string, id: string) => sectionSha(readSection(body, id) ?? '') !== sha;
      return (
        revised.moved.includes(name) ||
        behind(prechecksBody, `precheck:${name}`) ||
        behind(testingBody, `testing:${name}`)
      );
    });
  const repos = await refreshMovedRepos(client, config, release, {
    ...options,
    manifest: revised.manifest,
    moved: stale,
  });

  signal?.throwIfAborted();
  const gates = await rerenderGates(context);
  signal?.throwIfAborted();
  const deploys = await rerenderDeploys(context, deploy);
  signal?.throwIfAborted();
  const tags = await tagCandidate(context);

  return {
    version,
    issue: { number: issue.number, url: issue.url },
    rev: revised.manifest.rev,
    moved: revised.moved,
    refreshed: stale.filter((name) => !repos.superseded.includes(name)),
    superseded: repos.superseded,
    tags,
    events: [...reposted, ...repos.events, ...gates, ...deploys],
    ignored,
  };
}
