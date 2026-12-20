import type { GitHubClient } from '../client.js';
import { GitHubApiError } from '../errors.js';

/** `@org/slug` split in two, or `undefined` for anything that is not a team. */
export function parseTeam(approver: string): { org: string; slug: string } | undefined {
  const match = /^@?([^/\s]+)\/([^/\s]+)$/.exec(approver.trim());
  return match ? { org: match[1]!, slug: match[2]! } : undefined;
}

/**
 * Whether `login` is an active member of the team. A pending invitation is not membership, and a
 * 404 is how GitHub answers for a login that is not on the team. A 403 means the token cannot
 * read the team's membership, which is `unreadable`: it says nothing about the login.
 */
export type TeamAnswer = 'member' | 'not-member' | 'unreadable';

export async function teamMembership(
  client: GitHubClient,
  { org, slug }: { org: string; slug: string },
  login: string,
): Promise<TeamAnswer> {
  try {
    const { data } = await client.rest.teams.getMembershipForUserInOrg({
      org,
      team_slug: slug,
      username: login,
    });
    return data.state === 'active' ? 'member' : 'not-member';
  } catch (error) {
    if (error instanceof GitHubApiError && !error.rateLimit) {
      if (error.status === 404) return 'not-member';
      if (error.status === 403) return 'unreadable';
    }
    throw error;
  }
}
