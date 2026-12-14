import type { GitHubClient } from '../client.js';

/** The login of the user the token belongs to. */
export async function viewerLogin(client: GitHubClient): Promise<string> {
  const { data } = await client.rest.users.getAuthenticated();
  return data.login;
}

export interface ViewerIdentity {
  login: string;
  /** The OAuth scopes of a classic or `gh` token. Undefined for any other token. */
  scopes?: string[];
}

/** The login of the token's user and, for a classic token, its scopes. One request. */
export async function viewerIdentity(client: GitHubClient): Promise<ViewerIdentity> {
  const { data, headers } = await client.rest.users.getAuthenticated();
  const header = headers['x-oauth-scopes'];
  if (header === undefined) return { login: data.login };
  const scopes = String(header)
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
  return { login: data.login, scopes };
}
