/** Finds the release a command acts on: an open issue in the meta repo that is one. */
import { listOpenIssues, type Issue } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { parseManifest, type Manifest } from '../state/manifest.js';

const RELEASE_LABEL = 'release';
const TITLE = /^Release (.+)$/;

export interface OpenRelease {
  /** The meta repo the issue is in, as `owner/name`. */
  repo: string;
  issue: Issue;
  manifest: Manifest;
  version: string;
}

/** There is no open release, or none of the version asked for. */
export class NoOpenReleaseError extends Error {
  override readonly name = 'NoOpenReleaseError';
}

/** More than one release matches, so none of them can be picked. */
export class AmbiguousReleaseError extends Error {}

/**
 * The open issue labelled `release` whose body holds a manifest and whose title is
 * "Release <version>". With `version`, only that release counts; with `number`, only that issue.
 *
 * @throws NoOpenReleaseError when none matches.
 * @throws AmbiguousReleaseError naming each candidate when more than one does.
 * @throws ManifestCorruptError when a labelled issue's manifest block is damaged.
 */
export async function findOpenRelease(
  client: GitHubClient,
  metaRepo: string,
  { version, number }: { version?: string; number?: number } = {},
): Promise<OpenRelease> {
  const issues = await listOpenIssues(client, { repo: metaRepo, label: RELEASE_LABEL });
  const releases = issues.flatMap((issue): OpenRelease[] => {
    const manifest = parseManifest(issue.body, { repo: metaRepo, number: issue.number });
    const title = TITLE.exec(issue.title.trim());
    return manifest && title ? [{ repo: metaRepo, issue, manifest, version: title[1]! }] : [];
  });

  const matches = releases.filter(
    (release) =>
      (version === undefined || release.version === version) &&
      (number === undefined || release.issue.number === number),
  );
  const [found, ...others] = matches;
  if (!found) {
    throw new NoOpenReleaseError(
      number !== undefined
        ? `No release is open in ${metaRepo}#${number}`
        : version === undefined
          ? `No release is open in ${metaRepo}`
          : `No open release ${version} in ${metaRepo}`,
    );
  }
  if (others.length === 0) return found;

  const names = matches.map((release) => `${release.version} (#${release.issue.number})`);
  // `--version` cannot tell apart two issues for the same version.
  const advice =
    version === undefined && new Set(matches.map((release) => release.version)).size > 1
      ? 'Pick one with --version'
      : 'Close the duplicates';
  throw new AmbiguousReleaseError(
    `More than one release is open in ${metaRepo}: ${names.join(', ')}. ${advice}.`,
  );
}
