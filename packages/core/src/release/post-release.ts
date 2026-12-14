/**
 * After a release, a fix that shipped without being on its source branch has to flow back, or
 * the next release undoes it.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { gatesSectionId } from '../gates/model.js';
import { compareRefs } from '../github/adapters/compare.js';
import type { GitHubClient } from '../github/client.js';
import { rerenderSection } from '../render/checkboxes.js';
import { renderSections } from '../render/render.js';
import {
  AuditEventV1,
  readIssueEvents,
  trustFrom,
  type AuditEvent,
  type IgnoredComment,
} from '../state/events.js';
import type { OpenRelease } from './find.js';
import { updateIssueGuarded } from './guard.js';
import { unchangedManifest } from './record.js';
import { changedRepos } from './tags.js';

/** A `backmerge.required` names at most this many commits, so that its comment can be posted. */
const MAX_EVENT_COMMITS = 1000;

const SECTION = 'release:backmerge';

export interface PostReleaseBackmergeOptions {
  /** The events' time. */
  at: string;
  /** Login of who is closing the release. */
  actor?: string;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface MissingBackmerge {
  /** The repo's `name` in `mishka.yml`. */
  repo: string;
  /** The shipped SHA. */
  sha: string;
  /** SHAs of the commits the source branch lacks, oldest first. */
  commits: string[];
}

export interface PostReleaseBackmerge {
  /** The repos that need a backmerge, in config order. */
  missing: MissingBackmerge[];
  ignored: IgnoredComment[];
}

/**
 * Checks that each changed repo's source branch contains the SHA the release shipped. For those
 * that do not, writes one manual item each in the release issue's backmerge section, and posts
 * one `backmerge.required` per repo, unless the same one is already recorded. When every source
 * branch contains its SHA, nothing is written.
 *
 * @throws GitHubApiError when a repo cannot be compared; nothing is written.
 * @throws ReleaseUsageError when the manifest changed while this was running.
 * @throws UnpostedEventsError when the section was written but an event could not be posted.
 */
export async function postReleaseBackmerge(
  client: GitHubClient,
  config: Pick<CentralConfig, 'environments' | 'release' | 'repos'>,
  release: OpenRelease,
  { at, actor, bot }: PostReleaseBackmergeOptions,
): Promise<PostReleaseBackmerge> {
  const missing: MissingBackmerge[] = [];
  const items: { id: string; fact: string; text: string }[] = [];

  for (const { name, repo, source, target, sha } of changedRepos(config, release.manifest)) {
    // What the shipped SHA has that the source branch does not.
    const { commits } = await compareRefs(
      client,
      { repo, base: source, head: sha },
      { files: false },
    );
    if (!commits.length) continue;

    const shas = commits.map((commit) => commit.sha);
    missing.push({ repo: name, sha, commits: shas });
    const count = `${shas.length} commit${shas.length === 1 ? '' : 's'}`;
    items.push({
      id: `backmerge:${name}`,
      // Another missing commit unticks the box.
      fact: [sha, ...shas].join(','),
      text: `Post-release backmerge for ${name}: merge \`${sha.slice(0, 7)}\` (${count}) from ${target} into ${source}`,
    });
  }
  if (!missing.length) return { missing, ignored: [] };

  const { content } = renderSections('release', {
    version: '',
    releaseId: '',
    environments: [],
    subIssues: {},
    repos: [],
    gates: { environments: [] },
    backmerge: { items },
  }).find((section) => section.id === SECTION)!;
  const order = [
    'release:summary',
    'release:repos',
    ...config.environments.map(({ name }) => gatesSectionId(name)),
    SECTION,
  ];

  const ref = { repo: release.repo, number: release.issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  let ignored: IgnoredComment[] = [];

  // Only reads in here: it runs again when the body changes before the write.
  await updateIssueGuarded(client, ref, async (current) => {
    unchangedManifest(current, release);
    const record = await readIssueEvents(client, ref, trust);
    ignored = record.ignored;
    const { body, event: lost } = rerenderSection(current.body, SECTION, content, {
      order,
      at,
      ...(actor !== undefined && { actor }),
    });

    const events: AuditEvent[] = missing.flatMap(({ repo, commits }) => {
      // The newest ones, so that a further commit is still a new event.
      const named = commits.slice(-MAX_EVENT_COMMITS);
      const recorded = record.events.some(
        ({ event }) =>
          event.type === 'backmerge.required' &&
          event.repo === repo &&
          event.commits.join() === named.join(),
      );
      if (recorded) return [];
      return AuditEventV1.parse({
        v: 1,
        type: 'backmerge.required',
        repo,
        commits: named,
        at,
        ...(actor !== undefined && { actor }),
      });
    });
    return { body, events: [...events, ...(lost ? [lost] : [])] };
  });

  return { missing, ignored };
}
