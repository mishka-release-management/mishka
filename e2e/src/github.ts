/** GitHub clients for the harness, built the one way Mishka builds them: core's client. */
import { appJwtAuth, createGitHubClient, type GitHubClient } from '@mishka-release/core';
import type { Settings } from './settings.js';

export interface Clients {
  /** The test user: every "I" and "the owner" step. */
  user: GitHubClient;
  /** The second org member, when its token is set. */
  second?: GitHubClient;
  /** The App itself, with a JWT: webhook config and deliveries. */
  app: GitHubClient;
}

export const tokenClient = (token: string) =>
  createGitHubClient({ auth: { token: async () => token } });

export async function createClients(settings: Settings): Promise<Clients> {
  const [user, app, second] = await Promise.all([
    tokenClient(settings.token),
    createGitHubClient({
      auth: appJwtAuth({ appId: settings.app.id, privateKey: settings.app.privateKey }),
    }),
    settings.secondToken ? tokenClient(settings.secondToken) : undefined,
  ]);
  return { user, app, ...(second ? { second } : {}) };
}

/** `owner/name` split for the REST methods. */
export function split(repo: string): { owner: string; repo: string } {
  const [owner, name] = repo.split('/');
  if (!owner || !name) throw new Error(`Not an owner/name repo: ${repo}`);
  return { owner, repo: name };
}

/** The login of a token's user. */
export async function loginOf(client: GitHubClient): Promise<string> {
  const { data } = await client.rest.users.getAuthenticated();
  return data.login;
}
