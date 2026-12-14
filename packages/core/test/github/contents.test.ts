import { describe, expect, it } from 'vitest';
import { createGitHubClient, getFileText, GitHubApiError } from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REF = '1405df66cbe219b0bf6355bc3d60361a8376b6b4';
const FILE = { repo: 'mishka-demo/demo-web', path: '.env.example', ref: REF };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  return { client, requests: fake.requests };
}

describe('getFileText', () => {
  it('Missing file', async () => {
    const { client } = await clientFor('contents-not-found');

    await expect(getFileText(client, FILE)).resolves.toBeNull();
  });

  it('returns the text of a file at the ref', async () => {
    const { client, requests } = await clientFor('env/example-removed');

    const text = await getFileText(client, FILE);

    expect(text).toContain('export API_TOKEN=fake-token-before\n');
    expect(requests.map(({ url }) => url)).toEqual([
      `https://api.github.com/repos/mishka-demo/demo-web/contents/.env.example?ref=${REF}`,
    ]);
  });

  it('refuses a directory', async () => {
    const { client } = await clientFor('contents-directory');

    await expect(getFileText(client, FILE)).rejects.toThrow('not a file of at most 1 MB');
  });

  it('refuses a file too large for GitHub to include', async () => {
    const fixture = loadFixture('env/example-removed');
    const body = { ...(fixture.body as object), encoding: 'none', content: '' };
    const { client } = await clientFor({ ...fixture, body });

    await expect(getFileText(client, FILE)).rejects.toThrow('not a file of at most 1 MB');
  });

  it('passes on any other error', async () => {
    const { client } = await clientFor('contents-forbidden');

    await expect(getFileText(client, FILE)).rejects.toThrow(GitHubApiError);
  });
});
