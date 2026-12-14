/** A GitHub that answers only `GET /repos/{o}/{r}/installation`. No network. */
import { APP_EVENTS, APP_PERMISSIONS } from '../../src/app/manifest.js';

export interface FakeInstallation {
  permissions: Record<string, string>;
  events: string[];
  suspended_at: string | null;
}

/** An installation that was granted everything the App asks for. */
export const complete = (): FakeInstallation => ({
  permissions: { ...APP_PERMISSIONS },
  events: [...APP_EVENTS],
  suspended_at: null,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** By `owner/name`: an installation, or a status to fail with. A repo not named is a 404. */
export function installationsFetch(repos: Record<string, FakeInstallation | number>) {
  const requests: { method: string; path: string; authorization: string }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = decodeURIComponent(url.pathname);
    const authorization = new Headers(init?.headers).get('authorization') ?? '';
    requests.push({ method: init?.method ?? 'GET', path, authorization });
    const [, repo] = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(path) ?? [];
    const answer = repo === undefined ? 404 : (repos[repo] ?? 404);
    const response =
      typeof answer === 'number'
        ? json(answer, { message: answer === 404 ? 'Not Found' : 'Refused' })
        : json(200, { id: 7001, ...answer });
    return Object.defineProperty(response, 'url', { value: String(input) });
  };
  return { fetch, requests };
}
