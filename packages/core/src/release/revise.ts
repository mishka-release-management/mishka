/**
 * A fix that lands on a source branch during a release becomes a new, numbered manifest
 * revision, so that the record always says which SHAs the release is made of.
 */
import type { ResolvedConfig } from '../config/loader.js';
import { gatesSectionId } from '../gates/model.js';
import { getBranchHead } from '../github/adapters/repos.js';
import type { GitHubClient } from '../github/client.js';
import { renderSections } from '../render/render.js';
import { writeSection } from '../render/sections.js';
import { AuditEventV1 } from '../state/events.js';
import {
  ManifestCorruptError,
  parseManifest,
  writeManifest,
  type Manifest,
} from '../state/manifest.js';
import type { OpenRelease } from './find.js';
import { updateIssueGuarded } from './guard.js';
import { repoRows } from './open.js';
import { ReleaseUsageError } from './record.js';

export interface ReviseOptions {
  /** The event's time. */
  at: string;
  /** Login of who asked for the refresh. */
  actor?: string;
}

export interface RevisedManifest {
  /** The manifest as the release issue now has it. */
  manifest: Manifest;
  /** The names of the repos this run recorded as moved, in config order. */
  moved: string[];
}

/** The body with its repositories table rendered from `manifest`. Other sections stay. */
function writeRepos(body: string, config: ResolvedConfig, manifest: Manifest): string {
  const { content } = renderSections('release', {
    version: '',
    releaseId: '',
    environments: [],
    subIssues: {},
    repos: repoRows(config, manifest),
    gates: { environments: [] },
  }).find((section) => section.id === 'release:repos')!;
  const order = [
    'release:summary',
    'release:repos',
    ...config.environments.map(({ name }) => gatesSectionId(name)),
  ];
  return writeSection(body, 'release:repos', content, { order });
}

/**
 * Compares each repo's source branch head with the release's manifest. When any moved, writes
 * the next revision and the repositories table, and posts one `manifest.revised` naming the
 * moved repos. A branch that was force-pushed backwards has moved too. When none moved, nothing
 * is written.
 *
 * The heads are read after the issue body, inside the guarded change. A revision that another
 * run wrote can then only be older than the heads, so it is never undone by stale ones.
 *
 * @throws ReleaseUsageError when `mishka.yml` and the manifest list different repos.
 * @throws GitHubApiError when a branch cannot be read; nothing is written.
 * @throws UnpostedEventsError when the revision was written but its event could not be posted.
 */
export async function reviseManifest(
  client: GitHubClient,
  config: ResolvedConfig,
  { repo, issue, version }: OpenRelease,
  { at, actor }: ReviseOptions,
): Promise<RevisedManifest> {
  const ref = { repo, number: issue.number };
  let revised!: RevisedManifest;

  // Only reads in here: it runs again when the body changes before the write.
  await updateIssueGuarded(client, ref, async ({ body }) => {
    const manifest = parseManifest(body, ref);
    if (!manifest) throw new ManifestCorruptError(ref, 'the block is missing');
    const listed = config.repos.map(({ name }) => name);
    if (
      listed.length !== Object.keys(manifest.repos).length ||
      !listed.every((name) => Object.hasOwn(manifest.repos, name))
    ) {
      throw new ReleaseUsageError(
        `mishka.yml does not list the same repos as release ${version}'s manifest.`,
      );
    }

    const moves: { repo: string; old_sha: string; new_sha: string; compare_url: string }[] = [];
    for (const { name, repo: fullName, source } of config.repos) {
      const head = await getBranchHead(client, { repo: fullName, branch: source });
      const { sha } = manifest.repos[name]!;
      if (head === sha) continue;
      moves.push({
        repo: name,
        old_sha: sha,
        new_sha: head,
        compare_url: `https://github.com/${fullName}/compare/${sha}...${head}`,
      });
    }

    const moved = moves.map((move) => move.repo);
    if (!moves.length) {
      revised = { manifest, moved };
      return { body };
    }

    const heads = new Map(moves.map((move) => [move.repo, move.new_sha]));
    const next: Manifest = {
      ...manifest,
      rev: manifest.rev + 1,
      // In the manifest's own order, which a sign-off's fingerprint depends on.
      repos: Object.fromEntries(
        Object.entries(manifest.repos).map(([name, entry]) => {
          const sha = heads.get(name);
          return [name, sha === undefined ? entry : { sha, status: 'changed' as const }];
        }),
      ),
    };
    revised = { manifest: next, moved };

    const event = AuditEventV1.parse({
      v: 1,
      type: 'manifest.revised',
      rev: next.rev,
      repos: moves,
      at,
      ...(actor !== undefined && { actor }),
    });
    return { body: writeRepos(writeManifest(body, next, ref), config, next), events: [event] };
  });

  return revised;
}
