import { readFileSync } from 'node:fs';

export interface Fixture {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export interface SentRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

export function loadFixture(name: string): Fixture {
  const file = new URL(`../fixtures/github/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(file, 'utf8')) as Fixture;
}

/** A `fetch` that replays the fixtures, by name or value, in order and records each request. */
export function fakeFetch(...fixtures: (string | Fixture)[]) {
  const requests: SentRequest[] = [];
  const queue = fixtures.map((fixture) =>
    typeof fixture === 'string' ? loadFixture(fixture) : fixture,
  );
  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push({
      method: init?.method ?? 'GET',
      url: String(input),
      headers: { ...(init?.headers as Record<string, string>) },
    });
    const fixture = queue.shift();
    if (!fixture) throw new Error(`no fixture left for ${String(input)}`);
    const response = new Response(JSON.stringify(fixture.body), {
      status: fixture.status,
      headers: fixture.headers,
    });
    // A real response knows its URL, which pagination reads on namespaced lists.
    return Object.defineProperty(response, 'url', { value: String(input) });
  };
  return { fetch, requests };
}
