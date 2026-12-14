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

  constructor(details: { repo: string; tag: string; existingSha: string; requestedSha: string }) {
    super(
      `${details.repo}: tag "${details.tag}" already points at ${details.existingSha}, ` +
        `not ${details.requestedSha}; tags are never moved`,
      { status: 422 },
    );
    this.repo = details.repo;
    this.tag = details.tag;
    this.existingSha = details.existingSha;
    this.requestedSha = details.requestedSha;
  }
}

/** The commit an existing tag points at, or undefined when there is no such tag. */
async function taggedCommit(
  client: GitHubClient,
  repo: string,
  tag: string,
): Promise<string | undefined> {
  const params = repoParams(repo);
  let target: { type: string; sha: string };
  try {
    const { data } = await client.rest.git.getRef({ ...params, ref: `tags/${tag}` });
    target = data.object;
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return undefined;
    throw error;
  }
  // An annotated tag points at a tag object, which may itself point at another one.
  while (target.type === 'tag') {
    const { data } = await client.rest.git.getTag({ ...params, tag_sha: target.sha });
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
