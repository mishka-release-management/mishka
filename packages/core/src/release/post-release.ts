/**
 * After a release, a fix that is on a target branch and not on its source branch has to flow
 * back, or the next release undoes it.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { gatesSectionId } from '../gates/model.js';
import { compareRefs } from '../github/adapters/compare.js';
import type { GitHubClient } from '../github/client.js';
import { rerenderSection } from '../render/checkboxes.js';
import { literal } from '../render/inline.js';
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
  /** The SHA the manifest holds for the repo. */
  sha: string;
  /** SHAs of the commits the source branch lacks: the shipped ones, then the target's others. */
  commits: string[];
}

export interface PostReleaseBackmerge {
  /** The repos that need a backmerge, in config order. */
  missing: MissingBackmerge[];
  ignored: IgnoredComment[];
}

/**
 * What the source branch lacks. `shipped` is what the shipped SHA, when given, has that the
 * source branch lost. `target` is what the target branch has, such as a hotfix made on it directly; merge
 * commits that change nothing are not counted.
 */
async function lackedBySource(
  client: GitHubClient,
  { repo, source, target, sha }: { repo: string; source: string; target: string; sha?: string },
): Promise<{ shipped: string[]; target: string[] }> {
  const shipped =
    sha === undefined
      ? []
      : (await compareRefs(client, { repo, base: source, head: sha }, { files: false })).commits;
  const onTarget = { repo, base: source, head: target };
  let ahead = await compareRefs(client, onTarget, { files: false });
  // The files are read only when there are commits to judge.
  if (ahead.commits.length) ahead = await compareRefs(client, onTarget);
  const shas = (commits: typeof ahead.commits) => commits.map((commit) => commit.sha);
  return { shipped: shas(shipped), target: ahead.files.length ? shas(ahead.commits) : [] };
}

/**
 * Checks that each of the release's source branches has what its target branch has, and that
 * each changed repo's still contains the SHA the release shipped. For each repo that fails, writes one manual item in the
 * release issue's backmerge section and posts one `backmerge.required`, unless the same one is
 * already recorded. When no source branch lacks anything, nothing is written.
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

  const { repos } = release.manifest;
  // Only a changed repo shipped something its source branch could have lost.
  const shipped = new Set(changedRepos(config, release.manifest).map(({ name }) => name));
  for (const { name, repo, source, target } of config.repos) {
    // A repo added to mishka.yml since the release opened is not part of it.
    if (!Object.hasOwn(repos, name)) continue;
    const { sha } = repos[name]!;
    const lacked = await lackedBySource(client, {
      repo,
      source,
      target,
      ...(shipped.has(name) && { sha }),
    });
    const commits = [...new Set([...lacked.shipped, ...lacked.target])];
    if (!commits.length) continue;

    missing.push({ repo: name, sha, commits });
    const count = `${commits.length} commit${commits.length === 1 ? '' : 's'}`;
    // Merging the target may not bring this one back, so it is named.
    const lost = lacked.shipped.length
      ? `; shipped \`${sha.slice(0, 7)}\` is not on ${literal(source)}`
      : '';
    items.push({
      id: `backmerge:${name}`,
      // Another missing commit unticks the box.
      fact: [...commits].sort().join(','),
      text: `Post-release backmerge for ${name}: merge ${literal(target)} into ${literal(source)} (${count})${lost}`,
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
