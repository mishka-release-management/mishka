/** What the Testing sub-issue lists: every pull request to validate, grouped by repo. */
import type { ResolvedConfig, ResolvedRepo } from '../config/loader.js';
import type { ComparedCommit } from '../github/adapters/compare.js';
import { listPullsBetween, listPullsMergedSince, type Pull } from '../github/adapters/pulls.js';
import { latestReleaseTag } from '../github/adapters/tags.js';
import type { GitHubClient } from '../github/client.js';
import type { TestingView } from '../render/render.js';
import type { Manifest } from '../state/manifest.js';

export interface TestingInventoryOptions {
  /** The version being released, such as `1.4.0`. */
  version: string;
  /** Where the 30 days of a first release are counted back from. */
  now: Date;
  /** Pull requests merged after this moment are flagged as added mid-release. */
  midReleaseAfter?: Date;
}

type RepoInventory = TestingView['repos'][number];

const FIRST_RELEASE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The most commits a note names. */
const LISTED = 10;

/** Whether the labels of a pull request let it in. GitHub label names ignore case. */
function labelFilter({ include_labels, exclude_labels }: NonNullable<ResolvedConfig['testing']>) {
  const lower = (names: readonly string[] = []) => new Set(names.map((name) => name.toLowerCase()));
  const include = lower(include_labels);
  const exclude = lower(exclude_labels);
  return ({ labels }: Pull) => {
    const names = [...lower(labels)];
    if (include.size > 0 && !names.some((name) => include.has(name))) return false;
    return !names.some((name) => exclude.has(name));
  };
}

/** Commits nobody can tick off, by SHA only: their messages are not for the issue. */
function unlinkedNote(commits: readonly ComparedCommit[]): string {
  const count = commits.length === 1 ? '1 commit is' : `${commits.length} commits are`;
  const listed = commits.slice(0, LISTED).map(({ sha }) => `\`${sha.slice(0, 7)}\``);
  const rest = commits.length > LISTED ? `, and ${commits.length - LISTED} more` : '';
  return `${count} not in any pull request: ${listed.join(', ')}${rest}`;
}

/** The repo's pull requests since its last release, before any label filtering. */
async function pullsToTest(
  client: GitHubClient,
  { release }: ResolvedConfig,
  { repo, source }: ResolvedRepo,
  sha: string,
  { version, now }: TestingInventoryOptions,
): Promise<{ pulls: Pull[]; note?: string }> {
  const last = await latestReleaseTag(client, {
    repo,
    pattern: release.id,
    before: version,
    rcTags: release.rc_tags,
  });
  if (!last) {
    const since = new Date(now.getTime() - FIRST_RELEASE_DAYS * DAY_MS);
    return {
      pulls: await listPullsMergedSince(client, { repo, branch: source, since }),
      note:
        'No previous release tag was found; listing pull requests merged in the last ' +
        `${FIRST_RELEASE_DAYS} days`,
    };
  }
  // The tag's commit, not its name, which a branch could share.
  const { pulls, unlinkedCommits } = await listPullsBetween(client, {
    repo,
    base: last.sha,
    head: sha,
    branch: source,
  });
  return {
    pulls,
    ...(unlinkedCommits.length > 0 && { note: unlinkedNote(unlinkedCommits) }),
  };
}

/**
 * The Testing sub-issue's view: for each repo, in config order, the pull requests merged into its
 * source branch since its last release tag, up to the manifest's SHA, filtered by the testing
 * labels. An unchanged repo is noted as such without any API call. Titles and authors are passed
 * on as GitHub has them; the renderer escapes them.
 *
 * @throws Error when the manifest has no entry for a configured repo.
 * @throws GitHubApiError when a repo cannot be read.
 */
export async function buildTestingInventory(
  client: GitHubClient,
  config: ResolvedConfig,
  manifest: Manifest,
  options: TestingInventoryOptions,
): Promise<TestingView> {
  const wanted = labelFilter(config.testing ?? {});
  const repos: RepoInventory[] = [];

  for (const repo of config.repos) {
    const { name } = repo;
    const frozen = Object.hasOwn(manifest.repos, name) ? manifest.repos[name] : undefined;
    if (!frozen) throw new Error(`The release manifest has no repo "${name}"`);
    if (frozen.status === 'unchanged') {
      repos.push({ name, note: 'No changes in this release', prs: [] });
      continue;
    }

    const { pulls, note } = await pullsToTest(client, config, repo, frozen.sha, options);
    repos.push({
      name,
      ...(note !== undefined && { note }),
      prs: pulls.filter(wanted).map(({ number, title, author, url, mergeSha, mergedAt }) => ({
        ...(options.midReleaseAfter !== undefined &&
          Date.parse(mergedAt) > options.midReleaseAfter.getTime() && { midRelease: true }),
        number,
        title,
        author: author ?? 'ghost',
        url,
        id: `testing:${name}:${number}`,
        // A tick holds for the change that was tested.
        fact: mergeSha ?? String(number),
      })),
    });
  }
  return { repos };
}
