/**
 * What a token needs in token (self-managed) mode, and whether it has it. GitHub cannot list a
 * token's permissions, so classic and OAuth tokens are judged by the scopes they report, and
 * every other token is probed. Nothing here ever changes anything in GitHub.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import type { GitHubClient } from './client.js';
import { parseTeam, teamMembership } from './adapters/teams.js';
import { GitHubApiError } from './errors.js';

export type Permission =
  | 'Issues: write'
  | 'Contents: read'
  | 'Contents: write'
  | 'Pull requests: read'
  | 'Actions: read'
  | 'Deployments: read';

/** An organization permission, probed on its own. */
export type OrgPermission = 'Members: read';

export const REQUIRED_PERMISSIONS: Readonly<Record<'meta' | 'service', readonly Permission[]>> = {
  meta: ['Issues: write', 'Contents: read'],
  service: ['Contents: write', 'Pull requests: read', 'Actions: read', 'Deployments: read'],
};

export interface PermissionCheck {
  permission: Permission | OrgPermission;
  /** `unknown` when GitHub's answer to a probe says neither yes nor no. */
  status: 'ok' | 'missing' | 'unknown';
  /** The HTTP status behind an `unknown`. */
  httpStatus?: number;
}

export interface RepoPermissions {
  /** `owner/name`. */
  repo: string;
  /** False when the repository does not exist or the token cannot see it. */
  reachable: boolean;
  /** Empty when the repository is unreachable. */
  checks: PermissionCheck[];
}

export interface TokenIdentity {
  /** Undefined for a token that belongs to no user, such as a workflow's `GITHUB_TOKEN`. */
  login?: string;
  /** The OAuth scopes of a classic or `gh` token. Undefined for any other token. */
  scopes?: string[];
}

export interface PermissionReport {
  /** True when every repository is reachable and every check is `ok`. */
  ok: boolean;
  token: TokenIdentity;
  /** The meta repo first, then the services in the order of `mishka.yml`. */
  repos: RepoPermissions[];
  /** Present when a team is an approver: whether the token can read team membership. */
  teams?: { team: string; check: PermissionCheck };
}

type Coordinates = { owner: string; repo: string };

type Probe = (client: GitHubClient, at: Coordinates) => Promise<unknown>;

/**
 * One request per permission for a token that reports no scopes. A write is probed with a body
 * that lacks a required field, so GitHub can only reject it: with 422 when the token may write,
 * with 403 when it may not. Completing one of these bodies would make the probe write.
 */
const PROBES: Record<Permission, Probe> = {
  // No `title`.
  'Issues: write': (client, at) =>
    client.rest.issues.create(at as Parameters<GitHubClient['rest']['issues']['create']>[0]),
  // No `sha`, and a ref that names nothing.
  'Contents: write': (client, at) =>
    client.rest.git.createRef({ ...at, ref: 'refs/heads/' } as Parameters<
      GitHubClient['rest']['git']['createRef']
    >[0]),
  'Contents: read': (client, at) => client.rest.repos.getContent({ ...at, path: '' }),
  'Pull requests: read': (client, at) => client.rest.pulls.list({ ...at, per_page: 1 }),
  'Actions: read': (client, at) =>
    client.rest.actions.listWorkflowRunsForRepo({ ...at, per_page: 1 }),
  'Deployments: read': (client, at) => client.rest.repos.listDeployments({ ...at, per_page: 1 }),
};

/** A 403 or 404 that is GitHub's answer about access, not a rate limit. */
const deniedWith = (error: unknown, ...statuses: number[]): error is GitHubApiError =>
  error instanceof GitHubApiError && !error.rateLimit && statuses.includes(error.status ?? 0);

async function probe(
  client: GitHubClient,
  at: Coordinates,
  permission: Permission,
): Promise<PermissionCheck> {
  const writes = permission.endsWith('write');
  try {
    await PROBES[permission](client, at);
    // A write probe that succeeds would mean GitHub accepted an invalid body: not a yes.
    return writes
      ? { permission, status: 'unknown', httpStatus: 201 }
      : { permission, status: 'ok' };
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.rateLimit || error.status === undefined) {
      throw error;
    }
    const { status, message } = error;
    if (status === 401) throw error;
    // The repository itself was just read, so a 404 for its deployments is a refusal too.
    const hidden = status === 404 && permission === 'Deployments: read';
    if (status === 403 || hidden) return { permission, status: 'missing' };
    // An empty repository has no contents to return, but the token was let in to ask.
    const empty = status === 404 && /repository is empty/i.test(message);
    if ((writes && status === 422) || empty) return { permission, status: 'ok' };
    return { permission, status: 'unknown', httpStatus: status };
  }
}

interface RepoFacts {
  private: boolean;
  /** Whether the user's role on the repository allows writing. */
  push: boolean;
}

/** What the scopes of a classic token, and the user's role, allow. */
function fromScopes(scopes: string[], facts: RepoFacts, permission: Permission): PermissionCheck {
  const covered = scopes.includes('repo') || (!facts.private && scopes.includes('public_repo'));
  // Reading a public repository takes no scope at all.
  const allowed = permission.endsWith('write') ? covered && facts.push : covered || !facts.private;
  return { permission, status: allowed ? 'ok' : 'missing' };
}

async function checkRepo(
  client: GitHubClient,
  repo: string,
  permissions: readonly Permission[],
  scopes: string[] | undefined,
): Promise<RepoPermissions> {
  const [owner = '', name = ''] = repo.split('/');
  const at = { owner, repo: name };
  let facts: RepoFacts;
  try {
    const { data } = await client.rest.repos.get(at);
    facts = { private: data.private, push: data.permissions?.push === true };
  } catch (error) {
    // GitHub answers 404 for a repository the token cannot see, and 403 when SSO blocks it.
    if (deniedWith(error, 403, 404)) return { repo, reachable: false, checks: [] };
    throw error;
  }

  const checks = await Promise.all(
    permissions.map((permission) =>
      scopes ? fromScopes(scopes, facts, permission) : probe(client, at, permission),
    ),
  );
  return { repo, reachable: true, checks };
}

async function identify(client: GitHubClient): Promise<TokenIdentity> {
  try {
    const { data, headers } = await client.rest.users.getAuthenticated();
    const header = headers['x-oauth-scopes'];
    if (header === undefined) return { login: data.login };
    const scopes = String(header)
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean);
    return { login: data.login, scopes };
  } catch (error) {
    // Installation tokens have no user. They have no scopes either, so they are probed.
    if (deniedWith(error, 403)) return {};
    throw error;
  }
}

/** Each repository once, with everything it is needed for. */
function required(metaRepo: string, config: CentralConfig): Map<string, Set<Permission>> {
  const byRepo = new Map<string, Set<Permission>>();
  const need = (repo: string, permissions: readonly Permission[]) => {
    // GitHub does not tell names apart by case.
    const known = [...byRepo.keys()].find((key) => key.toLowerCase() === repo.toLowerCase());
    const key = known ?? repo;
    byRepo.set(key, new Set([...(byRepo.get(key) ?? []), ...permissions]));
  };
  need(metaRepo, REQUIRED_PERMISSIONS.meta);
  for (const { repo } of config.repos) need(repo, REQUIRED_PERMISSIONS.service);
  return byRepo;
}

/**
 * When any approver is a team, probes one membership read. It is a read, so it writes nothing: a
 * 403 says the org "Members: read" permission is missing, and any other answer says the token may
 * ask (a 404 is the answer for a login that is not on the team).
 */
async function checkTeamAccess(
  client: GitHubClient,
  config: Pick<CentralConfig, 'environments'>,
  { login }: TokenIdentity,
): Promise<PermissionReport['teams']> {
  const approvers = config.environments.flatMap(({ gates = [] }) =>
    gates.flatMap((gate) => (gate.type === 'signoff' ? gate.approvers : [])),
  );
  const approver = approvers.find((name) => parseTeam(name));
  const team = approver && parseTeam(approver);
  if (!approver || !team) return undefined;
  const permission = 'Members: read';
  // An installation token has no user, so a login that cannot be on the team is asked about.
  const answer = await teamMembership(client, team, login ?? 'mishka-doctor-probe');
  const check: PermissionCheck =
    answer === 'unreadable' ? { permission, status: 'missing' } : { permission, status: 'ok' };
  return { team: approver, check };
}

/**
 * Checks the token against the meta repo and every service repo in `mishka.yml`. GitHub errors
 * that say nothing about access, such as bad credentials or a rate limit, are thrown.
 */
export async function checkPermissions(
  client: GitHubClient,
  config: CentralConfig,
  { metaRepo }: { metaRepo: string },
): Promise<PermissionReport> {
  const token = await identify(client);
  const repos = await Promise.all(
    [...required(metaRepo, config)].map(([repo, permissions]) =>
      checkRepo(client, repo, [...permissions], token.scopes),
    ),
  );
  const teams = await checkTeamAccess(client, config, token);
  const ok =
    repos.every(
      ({ reachable, checks }) => reachable && checks.every(({ status }) => status === 'ok'),
    ) &&
    (teams === undefined || teams.check.status === 'ok');
  return { ok, token, repos, ...(teams && { teams }) };
}
