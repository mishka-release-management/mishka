/**
 * Opening a release. `planRelease` only reads: it freezes one SHA per repo and works out what
 * the record will say. `openRelease` writes it as named operations, each of which first checks
 * whether it has happened, so that running it again after a failure finishes the job without
 * making anything twice.
 */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import {
  addSubIssue,
  createIssue,
  listOpenIssues,
  listSubIssues,
  postComment,
  type Issue,
} from '../github/adapters/issues.js';
import { getBranchHead } from '../github/adapters/repos.js';
import { bindSignal, type GitHubClient } from '../github/client.js';
import type { PrecheckItem } from '../prechecks/builtin/check.js';
import { refPath } from '../prechecks/builtin/commits.js';
import {
  runBuiltinPrechecks,
  toPrechecksView,
  type RepoPrechecks,
} from '../prechecks/builtin/run.js';
import type { runHook } from '../prechecks/hooks.js';
import { runRepoHooks } from '../prechecks/run-hooks.js';
import { buildDeployView } from '../render/deploy-checklist.js';
import { buildGatesView } from '../render/gates.js';
import {
  renderIssueBody,
  renderSections,
  sectionOrder,
  withShas,
  type ReleaseView,
  type TestingView,
} from '../render/render.js';
import { writeSection } from '../render/sections.js';
import {
  parseEventComment,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
} from '../state/events.js';
import { serializeManifest, writeManifest, type Manifest } from '../state/manifest.js';
import { buildTestingInventory } from '../testing/inventory.js';
import { findOpenRelease, NoOpenReleaseError, type OpenRelease } from './find.js';
import { prechecksBody, testingBody } from './fit.js';
import { updateIssueGuarded } from './guard.js';
import { releaseTagName, tagRevision } from './tags.js';

const RELEASE_LABEL = 'release';
/** Marks the sub-issues, so that one created but not yet linked can be found again. */
export const PART_LABEL = 'release-part';

/** Ties a sub-issue to its release, so that one left over from another is never taken. */
export const partMarker = (parent: number) => `<!-- mishka:part-of ${parent} -->`;

export const OPEN_OPERATIONS = [
  { name: 'create-parent', description: 'Create the release issue with manifest revision 1' },
  { name: 'post-release-opened', description: 'Record release.opened on the release issue' },
  { name: 'post-manifest-revised', description: 'Record manifest.revised for revision 1' },
  { name: 'tag-rc', description: 'Tag revision 1 as a release candidate, when rc_tags is on' },
  { name: 'run-hook-prechecks', description: 'Run command prechecks and record every result' },
  { name: 'create-prechecks', description: 'Create the Prechecks sub-issue' },
  { name: 'create-deploy', description: 'Create the Deploy sub-issue' },
  { name: 'create-testing', description: 'Create the Testing sub-issue' },
  { name: 'link-sub-issues', description: 'List the sub-issues on the release issue' },
] as const;

export type OpenOperationName = (typeof OPEN_OPERATIONS)[number]['name'];

export interface OpenOperationResult {
  name: OpenOperationName;
  /** `skipped` when it had been done already, or there was nothing to do. */
  status: 'done' | 'skipped';
}

/** A central command precheck, and the changed repos it will run for. */
export interface PlannedHook {
  id: string;
  label: string;
  /** The shell command, from `mishka.yml`. */
  run: string;
  repos: string[];
}

export interface ReleasePlan {
  version: string;
  releaseId: string;
  manifest: Manifest;
  /** The built-in prechecks' results, one per repo in config order. */
  prechecks: RepoPrechecks[];
  /** The command prechecks that opening will run, in `mishka.yml` order. */
  hooks: PlannedHook[];
  testing: TestingView;
  operations: readonly { name: OpenOperationName; description: string }[];
  /** The events' time. */
  at: string;
  actor?: string;
  releaseView: ReleaseView;
  bodies: { release: string; deploy: string; testing: string };
}

export interface PlanReleaseOptions {
  version: string;
  now: Date;
  /** Login of who is opening the release. */
  actor?: string;
  /** The manifest of a release that is already partly open, whose SHAs are kept. */
  frozen?: Manifest;
}

const compareUrl = ({ repo, target }: ResolvedRepo, sha: string) =>
  `https://github.com/${repo}/compare/${refPath(target)}...${sha}`;

/** The rows of the release issue's repositories table, in config order. */
export function repoRows(config: ResolvedConfig, manifest: Manifest): ReleaseView['repos'] {
  return config.repos.map((repo) => {
    const { sha, status } = manifest.repos[repo.name]!;
    return {
      name: repo.name,
      fullName: repo.repo,
      sha,
      status,
      ...(status === 'changed' && { compareUrl: compareUrl(repo, sha) }),
    };
  });
}

/**
 * Reads everything a new release record needs. Writes nothing and runs no hooks.
 *
 * @throws GitHubApiError when a repo cannot be read.
 */
export async function planRelease(
  client: GitHubClient,
  config: ResolvedConfig,
  { version, now, actor, frozen }: PlanReleaseOptions,
): Promise<ReleasePlan> {
  const at = now.toISOString();
  const prechecks: RepoPrechecks[] = [];
  const entries: [string, Manifest['repos'][string]][] = [];

  for (const repo of config.repos) {
    const kept = frozen && Object.hasOwn(frozen.repos, repo.name) ? frozen.repos[repo.name] : null;
    if (frozen && !kept) throw new Error(`The release manifest has no repo "${repo.name}"`);
    const sha =
      kept?.sha ?? (await getBranchHead(client, { repo: repo.repo, branch: repo.source }));
    const result = await runBuiltinPrechecks(client, repo, sha, undefined, {
      at,
      ...(actor !== undefined && { actor }),
    });
    prechecks.push(result);
    entries.push([repo.name, { sha, status: kept?.status ?? result.status }]);
  }

  const manifest: Manifest = frozen ?? {
    v: 1,
    rev: 1,
    env: config.environments[0]!.name,
    repos: Object.fromEntries(entries),
  };
  const releaseId = releaseTagName(config, version);
  const testing = await buildTestingInventory(client, config, manifest, { version, now });

  const gates = buildGatesView(config, manifest);
  const releaseView: ReleaseView = {
    version,
    releaseId,
    environments: config.environments.map(({ name }) => name),
    subIssues: {},
    repos: repoRows(config, manifest),
    // Only the environment the release is in can be signed off.
    gates: { environments: gates.environments.filter(({ name }) => name === manifest.env) },
  };

  const changed = config.repos.filter((repo) => manifest.repos[repo.name]!.status === 'changed');
  const hooks = (config.prechecks ?? []).flatMap(({ id, label, run }) => {
    const repos = changed
      .filter((repo) => repo.prechecks?.some((precheck) => precheck.id === id))
      .map(({ name }) => name);
    return repos.length ? [{ id, label, run, repos }] : [];
  });

  // Rendered now, so that a view that cannot be rendered stops the release before any write.
  const bodies = {
    release: writeManifest(renderIssueBody('release', releaseView), manifest, {
      repo: '',
      number: 0,
    }),
    deploy: renderIssueBody('deploy', buildDeployView(config, manifest)),
    testing: testingBody(
      withShas(testing, manifest),
      Object.fromEntries(
        releaseView.repos.flatMap((repo) =>
          repo.compareUrl ? [[repo.name, repo.compareUrl]] : [],
        ),
      ),
    ),
  };

  return {
    version,
    releaseId,
    manifest,
    prechecks,
    hooks,
    testing,
    operations: OPEN_OPERATIONS,
    at,
    ...(actor !== undefined && { actor }),
    releaseView,
    bodies,
  };
}

/** The open release of `version`, or `undefined` when there is none. */
export async function findRelease(
  client: GitHubClient,
  metaRepo: string,
  version: string,
): Promise<OpenRelease | undefined> {
  try {
    return await findOpenRelease(client, metaRepo, { version });
  } catch (error) {
    if (error instanceof NoOpenReleaseError) return undefined;
    throw error;
  }
}

export class ReleaseAlreadyOpenError extends Error {
  override readonly name = 'ReleaseAlreadyOpenError';
  readonly url: string;

  constructor(version: string, url: string) {
    super(`Release ${version} is already open: ${url}`);
    this.url = url;
  }
}

/** An operation failed or was stopped. Those before it are done and will not be repeated. */
export class OpenFailedError extends Error {
  override readonly name = 'OpenFailedError';
  readonly operation: OpenOperationName;
  /** The cause's own exit code, such as 2 for a GitHub error. */
  readonly exitCode: number | undefined;

  constructor(operation: OpenOperationName, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.operation = operation;
    this.exitCode = (cause as { exitCode?: number } | null)?.exitCode;
  }
}

export interface OpenReleaseOptions {
  /** The meta repo, as `owner/name`. */
  metaRepo: string;
  /** Finish a release that is already open instead of refusing. */
  resume?: boolean;
  /** Aborting stops a running hook and whatever has not started. */
  signal?: AbortSignal;
  /** Where hooks run. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook;
}

export interface OpenedRelease {
  issue: { number: number; url: string };
  subIssues: { prechecks: number; deploy: number; testing: number };
  operations: OpenOperationResult[];
}

/** What makes two events say the same thing, whenever and by whomever they were posted. */
function saying(event: AuditEvent): string {
  if (event.type === 'precheck.result') {
    return JSON.stringify([event.type, event.repo, event.check, event.status, event.summary]);
  }
  if (event.type === 'backmerge.required') {
    return JSON.stringify([event.type, event.repo, event.commits]);
  }
  return JSON.stringify([event.type]);
}

/** `saying`, of the event as its comment will hold it. */
function sayingWhenPosted(event: AuditEvent): string {
  return saying(parseEventComment({ body: renderEventComment(event), url: '' })!);
}

/**
 * Writes the release record that `plan` describes.
 *
 * @throws ReleaseAlreadyOpenError when the version is open and `resume` is not set.
 * @throws OpenFailedError naming the operation that failed or was stopped.
 */
export async function openRelease(
  unbound: GitHubClient,
  config: ResolvedConfig,
  plan: ReleasePlan,
  { metaRepo, resume = false, signal, cwd, runHook }: OpenReleaseOptions,
): Promise<OpenedRelease> {
  const client = bindSignal(unbound, signal);
  const { version, manifest, at, actor } = plan;
  const who = actor === undefined ? {} : { actor };
  const operations: OpenOperationResult[] = [];

  /** Runs one operation. `action` resolves to whether it changed anything. */
  async function operation(name: OpenOperationName, action: () => Promise<boolean>): Promise<void> {
    try {
      signal?.throwIfAborted();
      operations.push({ name, status: (await action()) ? 'done' : 'skipped' });
    } catch (error) {
      if (error instanceof ReleaseAlreadyOpenError) throw error;
      throw new OpenFailedError(name, error);
    }
  }

  let parent!: Issue;
  await operation('create-parent', async () => {
    const existing = await findRelease(client, metaRepo, version);
    if (existing) {
      if (!resume) throw new ReleaseAlreadyOpenError(version, existing.issue.url);
      if (serializeManifest(existing.manifest) !== serializeManifest(manifest)) {
        throw new Error('The release issue changed while the release was being read; run again');
      }
      parent = existing.issue;
      return false;
    }
    parent = await createIssue(client, {
      repo: metaRepo,
      title: `Release ${version}`,
      body: plan.bodies.release,
      labels: [...new Set([RELEASE_LABEL, ...(config.release.issue_labels ?? [])])],
    });
    return true;
  });
  const issue = { repo: metaRepo, number: parent.number };

  let recorded: AuditEvent[] | undefined;
  async function events(): Promise<AuditEvent[]> {
    recorded ??= (await readIssueEvents(client, issue, trustFrom(config))).events.map(
      ({ event }) => event,
    );
    return recorded;
  }
  async function post(event: AuditEvent): Promise<void> {
    await postComment(client, { ...issue, body: renderEventComment(event) });
    recorded?.push(event);
  }

  await operation('post-release-opened', async () => {
    if ((await events()).some(({ type }) => type === 'release.opened')) return false;
    await post({
      v: 1,
      type: 'release.opened',
      version,
      release_id: plan.releaseId,
      environments: config.environments.map(({ name }) => name),
      repos: config.repos.map(({ name }) => name),
      at,
      ...who,
    });
    return true;
  });

  await operation('post-manifest-revised', async () => {
    // A release past revision 1 had it recorded when it was opened.
    if (manifest.rev > 1) return false;
    const posted = await events();
    if (posted.some((event) => event.type === 'manifest.revised' && event.rev === 1)) return false;
    await post({
      v: 1,
      type: 'manifest.revised',
      rev: 1,
      repos: plan.releaseView.repos.map(({ name, sha, compareUrl: url }) => ({
        repo: name,
        old_sha: null,
        new_sha: sha,
        ...(url !== undefined && { compare_url: url }),
      })),
      at,
      ...who,
    });
    return true;
  });

  await operation('tag-rc', async () => {
    // Only revision 1 is opening's to tag; later ones are tagged by whatever makes them.
    if (manifest.rev > 1) return false;
    const release = { repo: metaRepo, issue: parent, manifest, version };
    return (await tagRevision(client, config, release, manifest, { at, ...who })).length > 0;
  });

  let linked: Issue[] | undefined;
  const linkedSubIssues = async () => (linked ??= await listSubIssues(client, issue));
  const marker = partMarker(parent.number);
  /** The sub-issue with this title, whether it is linked yet or was left unlinked. */
  async function part(title: string): Promise<{ number: number; linked: boolean } | undefined> {
    const under = (await linkedSubIssues()).find((sub) => sub.title === title);
    if (under) return { number: under.number, linked: true };
    const open = await listOpenIssues(client, { repo: metaRepo, label: PART_LABEL });
    const orphan = open.find((other) => other.title === title && other.body.includes(marker));
    return orphan && { number: orphan.number, linked: false };
  }
  const titleOf = (name: string) => `Release ${version}: ${name}`;

  /** Each repo's command prechecks. Filled only while the Prechecks sub-issue is to be made. */
  const hookItems = new Map<string, PrecheckItem[]>();
  let prechecksPart: Awaited<ReturnType<typeof part>>;

  async function runHooks(): Promise<AuditEvent[]> {
    const results: AuditEvent[] = [];
    for (const repo of config.repos) {
      if (manifest.repos[repo.name]!.status !== 'changed' || !repo.prechecks?.length) continue;
      const { items, events: said } = await runRepoHooks(client, repo, {
        release: { version, id: plan.releaseId, issue: parent.number },
        manifest,
        at,
        actor,
        signal,
        cwd,
        runHook,
      });
      hookItems.set(repo.name, items);
      results.push(...said);
    }
    return results;
  }

  await operation('run-hook-prechecks', async () => {
    prechecksPart = await part(titleOf('Prechecks'));
    // The sub-issue is only made once every result has been recorded.
    if (prechecksPart) return false;
    const results = [...plan.prechecks.flatMap((result) => result.events), ...(await runHooks())];
    const said = new Set((await events()).map(saying));
    let posted = false;
    for (const event of results) {
      if (said.has(sayingWhenPosted(event))) continue;
      signal?.throwIfAborted();
      await post(event);
      posted = true;
    }
    return posted || hookItems.size > 0;
  });

  const subIssues = { prechecks: 0, deploy: 0, testing: 0 };
  async function subIssue(
    key: keyof typeof subIssues,
    name: string,
    existing: Awaited<ReturnType<typeof part>>,
    body: () => string,
  ): Promise<boolean> {
    let found = existing;
    let changed = false;
    if (!found) {
      const created = await createIssue(client, {
        repo: metaRepo,
        title: titleOf(name),
        body: `${body()}\n${marker}\n`,
        labels: [PART_LABEL],
      });
      found = { number: created.number, linked: false };
      changed = true;
    }
    if (!found.linked) {
      await addSubIssue(client, { repo: metaRepo, parent: parent.number, child: found.number });
      changed = true;
    }
    subIssues[key] = found.number;
    return changed;
  }

  await operation('create-prechecks', () =>
    subIssue('prechecks', 'Prechecks', prechecksPart, () =>
      prechecksBody(
        withShas(
          toPrechecksView(
            plan.prechecks.map((result) => ({
              ...result,
              items: [...result.items, ...(hookItems.get(result.repo) ?? [])],
            })),
          ),
          manifest,
        ),
      ),
    ),
  );
  await operation('create-deploy', async () =>
    subIssue('deploy', 'Deploy', await part(titleOf('Deploy')), () => plan.bodies.deploy),
  );
  await operation('create-testing', async () =>
    subIssue('testing', 'Testing', await part(titleOf('Testing')), () => plan.bodies.testing),
  );

  await operation('link-sub-issues', async () => {
    const view = { ...plan.releaseView, subIssues };
    const summary = renderSections('release', view).find(({ id }) => id === 'release:summary')!;
    const order = sectionOrder('release', view);
    let changed = false;
    await updateIssueGuarded(client, issue, (current) => {
      const body = writeSection(current.body, summary.id, summary.content, { order });
      changed = body !== current.body;
      return { body };
    });
    return changed;
  });

  return { issue: { number: parent.number, url: parent.url }, subIssues, operations };
}
