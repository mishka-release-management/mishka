/**
 * The partial refresh: after a new manifest revision, only the repos it moved are checked again
 * and listed for testing again. A repo that did not move is neither read nor written, so what
 * its sections say stands byte for byte.
 */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import { listSubIssues, type IssueRef } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { runBuiltinPrechecks, toPrechecksView } from '../prechecks/builtin/run.js';
import type { runHook } from '../prechecks/hooks.js';
import { runRepoHooks } from '../prechecks/run-hooks.js';
import { rerenderSection } from '../render/checkboxes.js';
import { renderSections, sectionOrder } from '../render/render.js';
import {
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import { buildTestingInventory } from '../testing/inventory.js';
import type { OpenRelease } from './find.js';
import { cutSummaries, largest, limitPrs } from './fit.js';
import { postEvents, updateIssueGuarded } from './guard.js';
import { repoRows } from './open.js';
import { ReleaseUsageError } from './record.js';
import { releaseTagName } from './tags.js';

export interface RefreshReposOptions {
  /** The manifest as revised, which `reviseManifest` returns. */
  manifest: Manifest;
  /** The names of the repos that revision moved. */
  moved: readonly string[];
  /** The events' time. */
  at: string;
  /** Login of who asked for the refresh. */
  actor?: string;
  /** Aborting stops a running hook; a repo not yet written stays as it was. */
  signal?: AbortSignal;
  /** Where hooks run. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Replaces the hook runner, for tests. */
  runHook?: typeof runHook;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface RefreshedRepos {
  /** The events posted on the release issue by this run. */
  events: AuditEvent[];
  ignored: IgnoredComment[];
}

/** One repo's section of a sub-issue, rendered with at most `limit` of what can be left out. */
interface RepoSection {
  id: string;
  order: string[];
  max: number;
  content: (limit: number) => string;
}

/**
 * Writes one section, keeping ticks and every other byte, and as much of it as leaves the body
 * under GitHub's limit. Returns the `checklist.changed` event when a tick was lost.
 */
async function writeRepoSection(
  client: GitHubClient,
  issue: IssueRef,
  { id, order, max, content }: RepoSection,
  { at, actor }: RefreshReposOptions,
): Promise<AuditEvent[]> {
  let event: AuditEvent | undefined;
  await updateIssueGuarded(client, issue, (current) => {
    const body = largest(max, (limit) => {
      const written = rerenderSection(current.body, id, content(limit), {
        order,
        at,
        ...(actor !== undefined && { actor }),
      });
      event = written.event;
      return written.body;
    });
    // Not returned with the body: events live on the release issue, not on a sub-issue.
    return { body };
  });
  return event ? [event] : [];
}

/**
 * For each moved repo, in config order: runs its built-in prechecks and hooks on the new SHA,
 * renders its Prechecks section and posts the results, then renders its Testing section with the
 * pull requests merged since the release opened flagged. Ticks whose facts did not change stay.
 *
 * A failure leaves the repos before it refreshed. Running again with the same `moved` finishes
 * the rest, and records the results of those already done once more.
 *
 * @throws ReleaseUsageError when the release has no `release.opened` event or lacks a sub-issue;
 * nothing is written.
 * @throws IssueConflictError when a sub-issue keeps changing.
 * @throws UnpostedEventsError when a section was written but an event could not be posted.
 */
export async function refreshMovedRepos(
  client: GitHubClient,
  config: ResolvedConfig,
  { repo: metaRepo, issue, version }: OpenRelease,
  options: RefreshReposOptions,
): Promise<RefreshedRepos> {
  const { manifest, moved, at, actor, signal, cwd, runHook, bot } = options;
  const repos = config.repos.filter(({ name }) => moved.includes(name));
  if (!repos.length) return { events: [], ignored: [] };
  signal?.throwIfAborted();

  const parent = { repo: metaRepo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  const { events: recorded, ignored } = await readIssueEvents(client, parent, trust);
  const opened = recorded.find(({ event }) => event.type === 'release.opened')?.event;
  if (!opened) {
    throw new ReleaseUsageError(
      `Release ${version} has no release.opened event; run "mishka open ${version} --resume" first.`,
    );
  }
  const openedAt = new Date(opened.at);

  const subIssues = await listSubIssues(client, parent);
  function subIssue(name: string): IssueRef {
    const found = subIssues.find((sub) => sub.title === `Release ${version}: ${name}`);
    if (!found) {
      throw new ReleaseUsageError(
        `Release ${version} has no ${name} sub-issue; run "mishka open ${version} --resume" first.`,
      );
    }
    return { repo: metaRepo, number: found.number };
  }
  const prechecks = subIssue('Prechecks');
  const testing = subIssue('Testing');

  const releaseId = releaseTagName(config, version);
  const compareUrls = new Map(
    repoRows(config, manifest).map(({ name, compareUrl }) => [name, compareUrl]),
  );
  const names = config.repos.map(({ name }) => name);
  const prechecksOrder = sectionOrder('prechecks', {
    repos: names.map((name) => ({ name, items: [] })),
  });
  const testingOrder = sectionOrder('testing', {
    repos: names.map((name) => ({ name, prs: [] })),
  });

  const posted: AuditEvent[] = [];
  async function post(events: AuditEvent[]) {
    await postEvents(client, parent, events, events.map(renderEventComment));
    posted.push(...events);
  }

  async function refresh(repo: ResolvedRepo) {
    const { name } = repo;
    // Everything is read and run before the first write for this repo.
    const builtin = await runBuiltinPrechecks(client, repo, manifest.repos[name]!.sha, undefined, {
      at,
      ...(actor !== undefined && { actor }),
    });
    const hooks = await runRepoHooks(client, repo, {
      release: { version, id: releaseId, issue: issue.number },
      manifest,
      at,
      actor,
      signal,
      cwd,
      runHook,
    });
    const inventory = await buildTestingInventory(
      client,
      { ...config, repos: [repo] },
      manifest,
      // Counted from the opening, so that a first release never drops a pull request it listed.
      { version, now: openedAt, midReleaseAfter: openedAt },
    );
    signal?.throwIfAborted();

    const checked = toPrechecksView([{ ...builtin, items: [...builtin.items, ...hooks.items] }])
      .repos[0]!;
    const lost = await writeRepoSection(
      client,
      prechecks,
      {
        id: `precheck:${name}`,
        order: prechecksOrder,
        max: Math.max(0, ...checked.items.map(({ summary }) => summary.length)),
        content: (limit) =>
          renderSections('prechecks', { repos: [cutSummaries(checked, limit)] })[0]!.content,
      },
      options,
    );
    await post([...builtin.events, ...hooks.events, ...lost]);

    const listed = inventory.repos[0]!;
    await post(
      await writeRepoSection(
        client,
        testing,
        {
          id: `testing:${name}`,
          order: testingOrder,
          max: listed.prs.length,
          content: (limit) =>
            renderSections('testing', {
              repos: [limitPrs(listed, limit, compareUrls.get(name))],
            })[0]!.content,
        },
        options,
      ),
    );
  }

  for (const repo of repos) {
    signal?.throwIfAborted();
    await refresh(repo);
  }
  return { events: posted, ignored };
}
