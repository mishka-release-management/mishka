import { loadFixture, type Fixture } from './fake-fetch.js';

/**
 * A `fetch` that answers by request path, for code that sends requests in parallel. Each route
 * is a fixture name or value; any other request fails.
 */
export function routeFetch(routes: Record<string, string | Fixture>) {
  const sent: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = `${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`;
    sent.push(request);
    const route = routes[request];
    if (!route) throw new Error(`no fixture for ${request}`);
    const fixture = typeof route === 'string' ? loadFixture(route) : route;
    return new Response(JSON.stringify(fixture.body), {
      status: fixture.status,
      headers: fixture.headers,
    });
  };
  return { fetch, sent };
}

/** Routes for a repo with both branches and no `.mishka.yml`. */
export function healthyRepo(repo: string, source = 'develop', target = 'main') {
  return {
    [`GET /repos/${repo}`]: 'validate/repo',
    [`GET /repos/${repo}/branches/${source}`]: 'validate/branch',
    [`GET /repos/${repo}/branches/${target}`]: 'validate/branch',
    [`GET /repos/${repo}/contents/.mishka.yml`]: 'validate/repo-file-not-found',
  };
}
