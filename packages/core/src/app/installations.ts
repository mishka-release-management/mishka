/**
 * Whether the App reaches every repository a release touches, with what it needs there (#60).
 * Only reads, made as the App itself (`appJwtAuth`): nothing in GitHub changes.
 */
import { repoParams } from '../github/adapters/params.js';
import type { GitHubClient } from '../github/client.js';
import { GitHubApiError, GitHubAuthError } from '../github/errors.js';
import { APP_EVENTS, APP_PERMISSIONS } from './manifest.js';

/** What each level of access allows, `write` including `read`. */
const RANK: Record<string, number> = { read: 1, write: 2, admin: 3 };

export interface MissingAppPermission {
  /** As GitHub names it, such as `pull_requests`. */
  permission: string;
  needed: 'read' | 'write';
  /** What the installation has instead, when it has any. */
  granted?: string;
}

export interface AppRepoInstallation {
  /** `owner/name`. */
  repo: string;
  /** False when no installation of the App covers the repository. */
  installed: boolean;
  /** An installation that was suspended gets no token and no webhooks. */
  suspended: boolean;
  missingPermissions: MissingAppPermission[];
  /** The webhook events the installation is not subscribed to. */
  missingEvents: string[];
}

export interface AppInstallationReport {
  /** True when every repository has the App, not suspended and with nothing missing. */
  ok: boolean;
  /** In the order given, each repository once. */
  repos: AppRepoInstallation[];
}

/** Permissions that only some configs need: `members` reads teams, for team approvers only. */
const ONLY_FOR_TEAMS = new Set(['members']);

export interface CheckAppInstallationsOptions {
  /** Whether a team is an approver, so that the `members` permission is needed. */
  teams?: boolean;
}

async function checkRepo(
  jwtClient: GitHubClient,
  repo: string,
  { teams = false }: CheckAppInstallationsOptions,
): Promise<AppRepoInstallation> {
  const result: AppRepoInstallation = {
    repo,
    installed: true,
    suspended: false,
    missingPermissions: [],
    missingEvents: [],
  };
  let installation;
  try {
    ({ data: installation } = await jwtClient.rest.apps.getRepoInstallation(repoParams(repo)));
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.rateLimit || error.network) throw error;
    if (error.status === 404) return { ...result, installed: false };
    if (error.status !== 401) throw error;
    // Said in App terms: the token mode's advice about `GH_TOKEN` would mislead.
    throw new GitHubAuthError(
      "GitHub did not accept the App's credentials: check MISHKA_APP_ID, " +
        'MISHKA_PRIVATE_KEY and the clock of this machine.',
    );
  }

  const granted = installation.permissions as Record<string, string | undefined>;
  for (const [permission, needed] of Object.entries(APP_PERMISSIONS)) {
    if (!teams && ONLY_FOR_TEAMS.has(permission)) continue;
    const has = granted[permission];
    if ((RANK[has ?? ''] ?? 0) >= RANK[needed]!) continue;
    result.missingPermissions.push({ permission, needed, ...(has ? { granted: has } : {}) });
  }
  const events = new Set<string>(installation.events);
  result.missingEvents = APP_EVENTS.filter((event) => !events.has(event));
  result.suspended = Boolean(installation.suspended_at);
  return result;
}

/**
 * Checks each repository's installation of the App against `APP_PERMISSIONS` and `APP_EVENTS`.
 * GitHub errors that say nothing about the installation, such as bad credentials or a rate
 * limit, are thrown.
 */
export async function checkAppInstallations(
  jwtClient: GitHubClient,
  repos: readonly string[],
  options: CheckAppInstallationsOptions = {},
): Promise<AppInstallationReport> {
  // GitHub does not tell names apart by case.
  const unique = new Map<string, string>();
  for (const repo of repos) {
    if (!unique.has(repo.toLowerCase())) unique.set(repo.toLowerCase(), repo);
  }
  const results = await Promise.all(
    [...unique.values()].map((repo) => checkRepo(jwtClient, repo, options)),
  );
  const ok = results.every(
    (r) => r.installed && !r.suspended && !r.missingPermissions.length && !r.missingEvents.length,
  );
  return { ok, repos: results };
}
