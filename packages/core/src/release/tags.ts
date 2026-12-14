/**
 * Release and release-candidate tags. A tag that is already on its commit is left alone without
 * a write or an event, so tagging can be run again. A tag is never moved: one on another commit
 * fails with `TagConflictError`.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { postComment } from '../github/adapters/issues.js';
import { createTag, taggedCommit } from '../github/adapters/tags.js';
import type { GitHubClient } from '../github/client.js';
import { readIssueEvents, renderEventComment, trustFrom } from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';

type TagConfig = Pick<CentralConfig, 'release' | 'repos'>;

export interface TagOptions {
  /** The events' time. */
  at: string;
  /** Login of who is tagging. */
  actor?: string;
  /** The App's bot login, in App mode, whose events `tagRevision` then trusts. */
  bot?: string;
}

export interface CreatedTag {
  /** The repo's `name` in `mishka.yml`. */
  repo: string;
  tag: string;
  sha: string;
}

/** `release.id` with `{version}` filled in, and `-rc.<rev>` for a release candidate. */
export function releaseTagName(
  { release }: Pick<CentralConfig, 'release'>,
  version: string,
  rev?: number,
): string {
  const name = release.id.replaceAll('{version}', () => version);
  return rev === undefined ? name : `${name}-rc.${rev}`;
}

/** The config's repos that are `changed` in the manifest, in config order. */
function changedRepos({ repos }: TagConfig, manifest: Manifest) {
  const known = new Set(repos.map(({ name }) => name));
  // A changed repo that was since renamed or removed would otherwise go untagged unnoticed.
  const lost = Object.entries(manifest.repos).find(
    ([name, { status }]) => status === 'changed' && !known.has(name),
  );
  if (lost) throw new Error(`mishka.yml has no repo "${lost[0]}", which the release changes`);
  return repos.flatMap(({ name, repo }) => {
    const entry = Object.hasOwn(manifest.repos, name) ? manifest.repos[name] : undefined;
    return entry?.status === 'changed' ? [{ name, repo, sha: entry.sha }] : [];
  });
}

/** Creates the tag in each repo, then records those that are new, even when a later one fails. */
async function tagRepos(
  client: GitHubClient,
  repos: ReturnType<typeof changedRepos>,
  tag: string,
  { repo: metaRepo, issue }: OpenRelease,
  { at, actor }: TagOptions,
): Promise<CreatedTag[]> {
  const created: CreatedTag[] = [];
  try {
    for (const { name, repo, sha } of repos) {
      // Read first: creating a tag that exists is a write GitHub refuses.
      if ((await taggedCommit(client, repo, tag)) === sha) continue;
      if ((await createTag(client, { repo, tag, sha })).created) {
        created.push({ repo: name, tag, sha });
      }
    }
  } finally {
    for (const made of created) {
      const body = renderEventComment({
        v: 1,
        type: 'tag.created',
        ...made,
        at,
        ...(actor !== undefined && { actor }),
      });
      await postComment(client, { repo: metaRepo, number: issue.number, body });
    }
  }
  return created;
}

/**
 * Tags the final SHA of each changed repo with the release's ID, and posts a `tag.created` for
 * each new tag. Unchanged repos get no tag.
 *
 * @returns the tags that were created.
 * @throws TagConflictError when a tag is on another commit. Repos before it keep their tags and
 * events.
 */
export async function tagShipped(
  client: GitHubClient,
  config: TagConfig,
  release: OpenRelease,
  options: TagOptions,
): Promise<CreatedTag[]> {
  const repos = changedRepos(config, release.manifest);
  return tagRepos(client, repos, releaseTagName(config, release.version), release, options);
}

/**
 * When `release.rc_tags` is on, tags the repos that revision `manifest.rev` moved with
 * `<id>-rc.<rev>`. Which repos moved is read from the revision's `manifest.revised` event, so
 * that event must be posted first. A repo that did not move keeps its earlier candidate tag.
 *
 * @returns the tags that were created.
 * @throws TagConflictError as `tagShipped` does.
 * @throws Error when the release issue has no `manifest.revised` for the revision.
 */
export async function tagRevision(
  client: GitHubClient,
  config: TagConfig,
  release: OpenRelease,
  manifest: Manifest,
  options: TagOptions,
): Promise<CreatedTag[]> {
  if (!config.release.rc_tags) return [];
  const issue = { repo: release.repo, number: release.issue.number };
  const { bot } = options;
  const trust = trustFrom(config, bot === undefined ? {} : { bot });
  const { events } = await readIssueEvents(client, issue, trust);
  const revisions = events.flatMap(({ event }) =>
    event.type === 'manifest.revised' && event.rev === manifest.rev ? [event] : [],
  );
  if (!revisions.length) {
    throw new Error(`The release issue has no manifest.revised for revision ${manifest.rev}`);
  }
  const moved = new Set(
    revisions.flatMap(({ repos }) =>
      repos.flatMap(({ repo, old_sha, new_sha }) => (old_sha === new_sha ? [] : [repo])),
    ),
  );
  const repos = changedRepos(config, manifest).filter(({ name }) => moved.has(name));
  const tag = releaseTagName(config, release.version, manifest.rev);
  return tagRepos(client, repos, tag, release, options);
}
