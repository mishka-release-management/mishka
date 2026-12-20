/** A recorded-fixture `fetch` for the harness's unit tests: no request leaves the process. */
import { readFileSync } from 'node:fs';
import { createGitHubClient } from '@mishka-release/core';

export interface Recorded {
  status: number;
  body: unknown;
}

export const fixture = (name: string): Recorded =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as Recorded;

export interface Call {
  method: string;
  path: string;
  body?: unknown;
}

/** Answers each `METHOD /path` from `routes`; anything else is a 404. Records every call. */
export function fakeFetch(routes: Record<string, Recorded | (() => Recorded)>) {
  const calls: Call[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const text = method === 'GET' ? '' : await request.text();
    calls.push({ method, path: url.pathname, ...(text ? { body: JSON.parse(text) } : {}) });
    const route = routes[`${method} ${url.pathname}`];
    const answer = typeof route === 'function' ? route() : route;
    return new Response(JSON.stringify(answer?.body ?? { message: 'Not Found' }), {
      status: answer?.status ?? 404,
      headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '4999' },
    });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

export const fakeClient = (fetch: typeof globalThis.fetch) =>
  createGitHubClient({ auth: { token: async () => 'ghs_REDACTED' }, fetch, throttle: false });

/** A clock that moves only when something sleeps. */
export function fakeClock(start = 0) {
  let now = start;
  return {
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
    },
  };
}
