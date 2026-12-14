import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { installationClients } from '../src/registry.js';

// Made for this run; no key is ever committed.
const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
});

/** Answers every token exchange, after failing the first `failures`. */
function fakeGitHub(failures = 0) {
  const urls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    urls.push(String(input));
    const failed = urls.length <= failures;
    const body = failed
      ? { message: 'Not Found' }
      : { token: 'ghs_REDACTED', expires_at: new Date(Date.now() + 3_600_000).toISOString() };
    return new Response(JSON.stringify(body), {
      status: failed ? 404 : 201,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch, urls };
}

const exchange = (id: number) => `https://api.github.com/app/installations/${id}/access_tokens`;

describe('installationClients', () => {
  it('keeps one client for each installation', async () => {
    const { fetch, urls } = fakeGitHub();
    const clientFor = installationClients({ appId: 1, privateKey }, { fetch, throttle: false });
    const [first, again, other] = await Promise.all([clientFor(7), clientFor(7), clientFor(8)]);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(urls.sort()).toEqual([exchange(7), exchange(8)]);
  });

  it('tries again after a failure', async () => {
    const { fetch, urls } = fakeGitHub(1);
    const clientFor = installationClients({ appId: 1, privateKey }, { fetch, throttle: false });
    await expect(clientFor(7)).rejects.toThrow('installation token');
    await expect(clientFor(7)).resolves.toBeDefined();
    expect(urls).toHaveLength(2);
  });
});
