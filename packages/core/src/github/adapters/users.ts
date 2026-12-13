import type { GitHubClient } from '../client.js';

/** The login of the user the token belongs to. */
export async function viewerLogin(client: GitHubClient): Promise<string> {
  const { data } = await client.rest.users.getAuthenticated();
  return data.login;
}
