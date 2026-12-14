/**
 * Closing a release. Every check comes before the first write that ends it: the release is in
 * its last environment, every gate there has passed, each changed repo's last deploy there is a
 * successful run of its manifest SHA, and no release tag is on another commit. Then come named
 * operations, each of which can tell it has happened, so that running it again after a failure
 * finishes the job without posting or tagging anything twice.
 *
 * The release issue is closed last: until then `findOpenRelease` still finds the release.
 */
import type { ResolvedConfig } from '../config/loader.js';
import {
  closeIssue,
  getIssue,
  listOpenIssues,
  listSubIssues,
  postComment,
} from '../github/adapters/issues.js';
import { TagConflictError, taggedCommit } from '../github/adapters/tags.js';
import type { GitHubClient } from '../github/client.js';
import type { runHook } from '../prechecks/hooks.js';
import {
  isOwner,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import type { OpenRelease } from './find.js';
import { GatesOpenError, gateChecker, recordGates } from './gate-check.js';
import { PART_LABEL, partMarker } from './open.js';
import { postReleaseBackmerge, type MissingBackmerge } from './post-release.js';
import { ReleaseUsageError, unchangedManifest, type GateReport } from './record.js';
import { recordDeploys } from './sync.js';
import { changedRepos, releaseTagName, tagShipped, type CreatedTag } from './tags.js';

export const CLOSE_OPERATIONS = [
  { name: 'record-gates', description: "Record the last environment's gate results" },
  { name: 'tag', description: 'Tag the shipped SHA of each changed repo' },
  { name: 'backmerge', description: 'List what has to be merged back into a source branch' },
  { name: 'post-closed', description: 'Record release.closed with the tags' },
  { name: 'close-sub-issues', description: 'Close the sub-issues as completed' },
  { name: 'close-release', description: 'Close the release issue as completed' },
] as const;

export type CloseOperationName = (typeof CLOSE_OPERATIONS)[number]['name'];

export interface CloseOperationResult<Name extends string = CloseOperationName> {
  name: Name;
  /** `skipped` when it had been done already, or there was nothing to do. */
  status: 'done' | 'skipped';
}

/** An operation of close or cancel failed or was stopped. Those before it are done. */
export class CloseFailedError extends Error {
  override readonly name = 'CloseFailedError';
  readonly operation: string;
  /** The cause's own exit code, such as 2 for a GitHub error. */
  readonly exitCode: number | undefined;

  constructor(operation: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.operation = operation;
    this.exitCode = (cause as { exitCode?: number } | null)?.exitCode;
  }
}

/**
 * Runs operations in order, noting what each did. A refusal passes through as itself; anything
 * else becomes a `CloseFailedError` naming the operation.
 */
export function operationRunner<Name extends string>(signal: AbortSignal | undefined) {
  const operations: CloseOperationResult<Name>[] = [];
  /** `action` resolves to whether it changed anything. */
  async function operation(name: Name, action: () => Promise<boolean>): Promise<void> {
    try {
      signal?.throwIfAborted();
      operations.push({ name, status: (await action()) ? 'done' : 'skipped' });
    } catch (error) {
      if (error instanceof GatesOpenError) throw error;
      throw new CloseFailedError(name, error);
    }
  }
  return { operations, operation };
}

/**
 * The release's Prechecks, Deploy and Testing sub-issues, including one that `open` made but
 * stopped before linking.
 */
export async function releaseParts(
  client: GitHubClient,
  { repo, issue, version }: OpenRelease,
): Promise<number[]> {
  const titles = ['Prechecks', 'Deploy', 'Testing'].map((name) => `Release ${version}: ${name}`);
  const linked = await listSubIssues(client, { repo, number: issue.number });
  const open = await listOpenIssues(client, { repo, label: PART_LABEL });
  const marker = partMarker(issue.number);
  return [
    ...new Set(
      [...linked, ...open.filter((other) => other.body.includes(marker))]
        .filter(({ title }) => titles.includes(title))
        .map(({ number }) => number),
    ),
  ];
}

/** A changed repo whose last deploy in the last environment does not show the manifest SHA. */
export interface UnverifiedDeploy {
  /** The repo's `name` in `mishka.yml`. */
  repo: string;
  manifestSha: string;
  /** What the last recorded run deployed, and how it ended; absent when there is none. */
  deployed?: { sha: string; conclusion: string; runUrl: string };
  /** False when `mishka.yml` gives the repo no deploy workflow, so none can be recorded. */
  workflow: boolean;
}

function deployLine(
  environment: string,
  { repo, manifestSha, deployed, workflow }: UnverifiedDeploy,
) {
  let found = `no successful ${environment} deploy recorded`;
  if (deployed) {
    found =
      deployed.conclusion === 'success'
        ? `deployed ${deployed.sha}`
        : `last deploy, of ${deployed.sha}, concluded ${deployed.conclusion}`;
  } else if (!workflow) {
    found += ' (mishka.yml gives it no deploy workflow)';
  }
  return `  ✗ ${repo}  ${found}  manifest ${manifestSha}`;
}

export class DeployNotVerifiedError extends Error {
  override readonly name = 'DeployNotVerifiedError';
  readonly repos: UnverifiedDeploy[];

  /** `warnings` are the sync's: they say why a run was not recorded. */
  constructor(environment: string, repos: UnverifiedDeploy[], warnings: readonly string[] = []) {
    super(
      [
        `Cannot close the release: the last ${environment} deploy does not match the manifest.`,
        ...repos.map((repo) => deployLine(environment, repo)),
        // Environment names in them come from GitHub, so none may start a line of its own.
        ...warnings.map((warning) => `Warning: ${warning.replace(/\s+/g, ' ')}`),
      ].join('\n'),
    );
    this.repos = repos;
  }
}

export interface CloseOptions {
  /** The events' time. */
  at: string;
  /** Login of who is closing, who must be a release owner. */
  actor: string;
  /** Where command gates run. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Aborting stops a running gate hook and whatever has not started. */
  signal?: AbortSignal;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface ClosedRelease {
  version: string;
  issue: { number: number; url: string };
  environment: string;
  /** The release tags, as `release.closed` lists them. */
  tags: CreatedTag[];
  /** The repos that need a post-release backmerge. */
  backmerge: MissingBackmerge[];
  /** The last environment's gates; empty when the release was already recorded as closed. */
  gates: GateReport[];
  operations: CloseOperationResult[];
  /** What the sync of deploy runs could not record. */
  warnings: string[];
  ignored: IgnoredComment[];
}

/** The same repos at the same SHAs. */
const sameTags = (a: CreatedTag[], b: CreatedTag[]) => {
  const key = (tags: CreatedTag[]) =>
    JSON.stringify(tags.map(({ repo, tag, sha }) => `${repo} ${tag} ${sha}`).sort());
  return key(a) === key(b);
};

/**
 * Closes the release: verifies it, tags what shipped, records it and closes its issues.
 *
 * Deploy runs are synced before they are judged, so a refused close may have written what
 * `syncDeploys` writes (the Deploy checklist and `deploy.run`, `deploy.mismatch` and
 * `checklist.changed` events) and nothing else.
 *
 * Once `release.closed` is recorded, running it again only closes the issues.
 *
 * @throws ReleaseUsageError when the actor is not a release owner, the release was cancelled or
 * is not in its last environment.
 * @throws GatesOpenError when a gate of the last environment is open.
 * @throws DeployNotVerifiedError when a changed repo's last deploy does not show its SHA.
 * @throws TagConflictError when a release tag is on another commit; nothing was tagged.
 * @throws CloseFailedError naming the operation that failed or was stopped.
 */
export async function closeRelease(
  client: GitHubClient,
  config: ResolvedConfig,
  release: OpenRelease,
  options: CloseOptions,
): Promise<ClosedRelease> {
  const { at, actor, signal, bot } = options;
  const { repo, issue, manifest, version } = release;
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });

  if (!isOwner(actor, trust)) {
    throw new ReleaseUsageError(`@${actor} is not a release owner, so cannot close a release.`);
  }

  let ignored: IgnoredComment[] = [];
  async function events(): Promise<AuditEvent[]> {
    const read = await readIssueEvents(client, ref, trust);
    ignored = read.ignored;
    return read.events.map(({ event }) => event);
  }
  const post = (event: AuditEvent) =>
    postComment(client, { ...ref, body: renderEventComment(event) });

  function notCancelled(recorded: AuditEvent[]) {
    if (recorded.some(({ type }) => type === 'release.cancelled')) {
      throw new ReleaseUsageError(
        `Release ${version} was cancelled; run "mishka cancel" again to close its issues.`,
      );
    }
  }

  const recorded = await events();
  notCancelled(recorded);
  const closed = recorded.find((event) => event.type === 'release.closed');
  const shipped = changedRepos(config, manifest);
  const tagName = releaseTagName(config, version);
  const tags = shipped.map(({ name, sha }) => ({ repo: name, tag: tagName, sha }));

  const { operations, operation } = operationRunner<CloseOperationName>(signal);
  let gates: GateReport[] = [];
  let backmerge: MissingBackmerge[] = [];
  let warnings: string[] = [];
  let checker: ReturnType<typeof gateChecker> | undefined;

  if (closed) {
    if (!sameTags(closed.tags, tags)) {
      throw new ReleaseUsageError(
        `Release ${version} is recorded as closed, but its manifest has changed since. ` +
          `What shipped is what release.closed lists; close the issue by hand.`,
      );
    }
  } else {
    const last = config.environments.at(-1)!.name;
    if (manifest.env !== last) {
      throw new ReleaseUsageError(
        `Release ${version} is in ${manifest.env}; promote to ${last} first.`,
      );
    }
    signal?.throwIfAborted();

    // 1. Record the deploy runs, so that what is judged is current.
    const { synced, deploys } = await recordDeploys(client, config, release, {
      at,
      actor,
      ...(bot !== undefined && { bot }),
    });
    warnings = synced.warnings;
    signal?.throwIfAborted();

    // 2. The gates.
    checker = gateChecker(client, config, release, options);
    const current = await getIssue(client, ref);
    unchangedManifest(current, release);
    await checker.passed(last, current.body);

    // 3. What is deployed.
    const unverified = shipped.flatMap(({ name, sha }): UnverifiedDeploy[] => {
      const run = deploys.findLast((other) => other.repo === name && other.environment === last);
      if (run?.conclusion === 'success' && run.sha === sha) return [];
      const workflow = config.repos.some((other) => other.name === name && other.deploy);
      return [
        {
          repo: name,
          manifestSha: sha,
          workflow,
          ...(run && {
            deployed: { sha: run.sha, conclusion: run.conclusion, runUrl: run.run_url },
          }),
        },
      ];
    });
    if (unverified.length) throw new DeployNotVerifiedError(last, unverified, warnings);

    // 4. No tag stands elsewhere: tags are permanent, so none is made unless all can be.
    for (const { repo: fullName, sha } of shipped) {
      const existingSha = await taggedCommit(client, fullName, tagName);
      if (existingSha !== undefined && existingSha !== sha) {
        throw new TagConflictError({
          repo: fullName,
          tag: tagName,
          existingSha,
          requestedSha: sha,
          advice: 'Nothing was tagged. Delete the stray tag on purpose, or cancel the release',
        });
      }
    }
  }

  /** Read again just before a step that cannot be taken back. */
  async function stillClosable(): Promise<AuditEvent[]> {
    unchangedManifest(await getIssue(client, ref), release);
    const now = await events();
    notCancelled(now);
    return now;
  }

  await operation('record-gates', async () => {
    if (!checker) return false;
    const done = await recordGates(client, config, release, checker, {
      environment: manifest.env,
      at,
      actor,
    });
    gates = done.gates;
    return done.changed;
  });

  await operation('tag', async () => {
    if (closed) return false;
    await stillClosable();
    const created = await tagShipped(client, config, release, { at, actor });
    // A run that stopped between a tag and its event left the tag unrecorded.
    const said = await events();
    const unrecorded = tags.filter(
      (made) =>
        !said.some(
          (event) =>
            event.type === 'tag.created' &&
            event.repo === made.repo &&
            event.tag === made.tag &&
            event.sha === made.sha,
        ),
    );
    for (const made of unrecorded) await post({ v: 1, type: 'tag.created', ...made, at, actor });
    return created.length > 0 || unrecorded.length > 0;
  });

  await operation('backmerge', async () => {
    if (closed) return false;
    ({ missing: backmerge } = await postReleaseBackmerge(client, config, release, {
      at,
      actor,
      ...(bot !== undefined && { bot }),
    }));
    return backmerge.length > 0;
  });

  await operation('post-closed', async () => {
    if (closed) return false;
    const now = await stillClosable();
    if (now.some(({ type }) => type === 'release.closed')) return false;
    await post({ v: 1, type: 'release.closed', version, tags, at, actor });
    return true;
  });

  await operation('close-sub-issues', async () => {
    let changed = false;
    for (const number of await releaseParts(client, release)) {
      signal?.throwIfAborted();
      if (await closeIssue(client, { repo, number, reason: 'completed' })) changed = true;
    }
    return changed;
  });

  await operation('close-release', () => closeIssue(client, { ...ref, reason: 'completed' }));

  return {
    version,
    issue: { number: issue.number, url: issue.url },
    environment: manifest.env,
    tags,
    backmerge,
    gates,
    operations,
    warnings,
    ignored,
  };
}
