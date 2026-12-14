import { loadFixture } from './fake-fetch.js';
import { routeFetch } from './route-fetch.js';

/** Routes for a repo where every permission probe succeeds. */
export function writableRepo(repo: string) {
  return {
    [`GET /repos/${repo}`]: 'doctor/repo-writer',
    [`GET /repos/${repo}/contents`]: 'doctor/read-ok',
    [`GET /repos/${repo}/pulls`]: 'doctor/read-ok',
    [`GET /repos/${repo}/actions/runs`]: 'doctor/read-ok',
    [`GET /repos/${repo}/deployments`]: 'doctor/read-ok',
    [`POST /repos/${repo}/issues`]: 'doctor/write-rejected-invalid',
    [`POST /repos/${repo}/git/refs`]: 'doctor/write-rejected-invalid',
  };
}

export interface Exchange {
  method: string;
  path: string;
  /** The parsed JSON body, or `{}` when none was sent. */
  body: Record<string, unknown>;
  status: number;
}

/** `routeFetch`, also recording what was sent with each request and how it was answered. */
export function doctorFetch(routes: Parameters<typeof routeFetch>[0]) {
  const exchanges: Exchange[] = [];
  const routed = routeFetch({ 'GET /user': loadFixture('doctor/user-fine-grained'), ...routes });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await routed.fetch(input, init);
    exchanges.push({
      method: init?.method ?? 'GET',
      path: new URL(String(input)).pathname,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : {},
      status: response.status,
    });
    return response;
  };
  return { fetch, exchanges };
}
