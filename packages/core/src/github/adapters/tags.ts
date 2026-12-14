/**
 * Tags on shipped commits. A tag is never moved: there is deliberately no code here that
 * updates or deletes a ref.
 */
import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';
import { repoParams } from './params.js';

/** The tag is already on another commit, so nothing was written. */
export class TagConflictError extends GitHubApiError {
  override name = 'TagConflictError';
  readonly repo: string;
  readonly tag: string;
  /** The commit the tag points at. */
  readonly existingSha: string;
  /** The commit the caller asked to tag. */
  readonly requestedSha: string;

  constructor(details: {
    repo: string;
    tag: string;
    existingSha: string;
    requestedSha: string;
    /** What the person can do about it. */
    advice?: string;
  }) {
    super(
      `${details.repo}: tag "${details.tag}" already points at ${details.existingSha}, ` +
        `not ${details.requestedSha}; tags are never moved` +
        (details.advice === undefined ? '' : `. ${details.advice}`),
      { status: 422 },
    );
    this.repo = details.repo;
    this.tag = details.tag;
    this.existingSha = details.existingSha;
    this.requestedSha = details.requestedSha;
  }
}

/** The commit an existing tag points at, or undefined when there is no such tag. */
export async function taggedCommit(
  client: GitHubClient,
  repo: string,
  tag: string,
): Promise<string | undefined> {
  let object: { type: string; sha: string };
  try {
    const { data } = await client.rest.git.getRef({ ...repoParams(repo), ref: `tags/${tag}` });
    object = data.object;
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return undefined;
    throw error;
  }
  return peel(client, repo, object);
}

/** The commit behind a ref's object. */
async function peel(
  client: GitHubClient,
  repo: string,
  object: { type: string; sha: string },
): Promise<string> {
  let target = object;
  // An annotated tag points at a tag object, which may itself point at another one.
  while (target.type === 'tag') {
    const { data } = await client.rest.git.getTag({ ...repoParams(repo), tag_sha: target.sha });
    target = data.object;
  }
  return target.sha;
}

/**
 * Creates a lightweight tag on a commit. `sha` is the full 40-character SHA. `created` is false,
 * and nothing is written, when the tag already points at that commit.
 *
 * @throws TagConflictError when the tag points at another commit.
 */
export async function createTag(
  client: GitHubClient,
  { repo, tag, sha }: { repo: string; tag: string; sha: string },
): Promise<{ created: boolean }> {
  try {
    await client.rest.git.createRef({ ...repoParams(repo), ref: `refs/tags/${tag}`, sha });
    return { created: true };
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 422) throw error;
    // GitHub answers 422 for an unknown SHA or a bad name too, so look for the tag.
    const existingSha = await taggedCommit(client, repo, tag);
    if (existingSha === undefined) throw error;
    if (existingSha !== sha) {
      throw new TagConflictError({ repo, tag, existingSha, requestedSha: sha });
    }
    return { created: false };
  }
}

interface Version {
  numbers: bigint[];
  /** Dot-separated prerelease identifiers; empty on a final release. */
  prerelease: string[];
}

const NUMBER = '(0|[1-9]\\d*)';
const IDENTIFIERS = '[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*';
const SEMVER = new RegExp(
  `^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(${IDENTIFIERS}))?(?:\\+${IDENTIFIERS})?$`,
);

function parseVersion(text: string): Version | undefined {
  const match = SEMVER.exec(text);
  if (!match) return undefined;
  const [, major, minor, patch, prerelease] = match;
  return {
    numbers: [BigInt(major!), BigInt(minor!), BigInt(patch!)],
    prerelease: prerelease?.split('.') ?? [],
  };
}

/** Whether `text` is a version that release tags can be compared with, such as `1.4.0`. */
export const isSemanticVersion = (text: string) => parseVersion(text) !== undefined;

const order = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

const compareNumbers = (a: Version, b: Version) =>
  a.numbers.reduce((result, number, i) => result || order(number, b.numbers[i]!), 0);

/** Semantic Versioning precedence: a prerelease comes before its final release. */
function compareVersions(a: Version, b: Version): number {
  const numbers = compareNumbers(a, b);
  if (numbers !== 0) return numbers;
  if (!a.prerelease.length || !b.prerelease.length) {
    return order(b.prerelease.length > 0, a.prerelease.length > 0);
  }
  for (let i = 0; i < Math.min(a.prerelease.length, b.prerelease.length); i += 1) {
    const [x, y] = [a.prerelease[i]!, b.prerelease[i]!];
    const [isX, isY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    // Numeric identifiers compare as numbers, and come before the others.
    const result = isX && isY ? order(BigInt(x), BigInt(y)) : order(isY, isX) || order(x, y);
    if (result !== 0) return result;
  }
  return order(a.prerelease.length, b.prerelease.length);
}

/** A release candidate tag of `version` belongs to it, though semver puts it earlier. */
const isCandidateOf = (tag: Version, version: Version) =>
  tag.prerelease[0] === 'rc' && compareNumbers(tag, version) === 0;

/**
 * The highest release tag before the version `before`, and the commit it is on, or null when the
 * repo has none. `pattern` is `release.id`, such as `rel/{version}`: a tag counts when what
 * stands for `{version}` is a semantic version. Prereleases count only with `rcTags`, and the
 * release candidates of `before` itself never do.
 *
 * @throws Error when `pattern` has no `{version}` or `before` is not a semantic version.
 */
export async function latestReleaseTag(
  client: GitHubClient,
  {
    repo,
    pattern,
    before,
    rcTags = false,
  }: { repo: string; pattern: string; before: string; rcTags?: boolean },
): Promise<{ tag: string; sha: string } | null> {
  const [prefix, suffix, ...rest] = pattern.split('{version}');
  if (prefix === undefined || suffix === undefined || rest.length > 0) {
    throw new Error(`release.id must contain {version} exactly once: "${pattern}"`);
  }
  const limit = parseVersion(before);
  if (!limit) throw new Error(`Not a semantic version, such as 1.4.0: "${before}"`);

  const refs = await client.paginate(client.rest.git.listMatchingRefs, {
    ...repoParams(repo),
    ref: `tags/${prefix}`,
    per_page: 100,
  });

  const start = `refs/tags/${prefix}`;
  let latest: { tag: string; version: Version; object: { type: string; sha: string } } | undefined;
  for (const { ref, object } of refs) {
    if (!ref.startsWith(start) || !ref.endsWith(suffix)) continue;
    const version = parseVersion(ref.slice(start.length, ref.length - suffix.length));
    if (!version || (version.prerelease.length > 0 && !rcTags)) continue;
    if (compareVersions(version, limit) >= 0 || isCandidateOf(version, limit)) continue;
    if (latest && compareVersions(version, latest.version) <= 0) continue;
    latest = { tag: ref.slice('refs/tags/'.length), version, object };
  }
  if (!latest) return null;
  return { tag: latest.tag, sha: await peel(client, repo, latest.object) };
}
