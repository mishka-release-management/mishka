/**
 * Release and release-candidate tags. A tag that is already on its commit is left alone without
 * a write or an event, so tagging can be run again. A tag is never moved: one on another commit
 * fails with `TagConflictError`.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { postComment } from '../github/adapters/issues.js';
import { createTag, TagConflictError, taggedCommit } from '../github/adapters/tags.js';
import type { GitHubClient } from '../github/client.js';
import { renderEventComment } from '../state/events.js';
import type { Manifest } from '../state/manifest.js';
import type { OpenRelease } from './find.js';

type TagConfig = Pick<CentralConfig, 'release' | 'repos'>;

export interface TagOptions {
  /** The events' time. */
  at: string;
  /** Login of who is tagging. */
  actor?: string;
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

/** The config's repos that are `changed` in the manifest, with their SHAs, in config order. */
export function changedRepos({ repos }: TagConfig, manifest: Manifest) {
  const known = new Set(repos.map(({ name }) => name));
  // A changed repo that was since renamed or removed would otherwise go untagged unnoticed.
  const lost = Object.entries(manifest.repos).find(
    ([name, { status }]) => status === 'changed' && !known.has(name),
  );
  if (lost) throw new Error(`mishka.yml has no repo "${lost[0]}", which the release changes`);
  return repos.flatMap((repo) => {
    const entry = Object.hasOwn(manifest.repos, repo.name) ? manifest.repos[repo.name] : undefined;
    return entry?.status === 'changed' ? [{ ...repo, sha: entry.sha }] : [];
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
 * When `release.rc_tags` is on, tags every changed repo with `<id>-rc.<rev>` at its SHA in
 * `manifest`, whether or not this revision moved it, so that one candidate name stands for the
 * whole release candidate.
 *
 * @returns the tags that were created.
 * @throws TagConflictError as `tagShipped` does, saying what to do about the stray tag.
 */
export async function tagRevision(
  client: GitHubClient,
  config: TagConfig,
  release: OpenRelease,
  manifest: Manifest,
  options: TagOptions,
): Promise<CreatedTag[]> {
  if (!config.release.rc_tags) return [];
  const repos = changedRepos(config, manifest);
  const tag = releaseTagName(config, release.version, manifest.rev);
  try {
    return await tagRepos(client, repos, tag, release, options);
  } catch (error) {
    if (!(error instanceof TagConflictError)) throw error;
    // A candidate tag on another commit is left over from an earlier use of the version.
    const { repo, existingSha, requestedSha } = error;
    const advice = 'Choose a new version, or delete the stray tag on purpose';
    throw new TagConflictError({ repo, tag, existingSha, requestedSha, advice });
  }
}
