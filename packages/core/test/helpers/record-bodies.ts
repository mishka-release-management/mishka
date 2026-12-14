import { fakeFetch, type Fixture } from './fake-fetch.js';

/** `fakeFetch`, also keeping what each request sent. */
export function recordingFetch(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const bodies: unknown[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    bodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
    return fake.fetch(input, init);
  };
  const sent = () => fake.requests.map(({ method, url }) => `${method} ${new URL(url).pathname}`);
  return { fetch, bodies, sent, requests: fake.requests };
}
