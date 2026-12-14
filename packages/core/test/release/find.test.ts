import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  findOpenRelease,
  ManifestCorruptError,
  NoOpenReleaseError,
} from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REPO = 'acme/demo-meta';

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  return { client, requests: fake.requests };
}

/** The one-release response with some of the release issue's fields replaced. */
function withIssue(...changes: object[]): Fixture {
  const fixture = loadFixture('release/open-one');
  const release = (fixture.body as object[]).at(-1)!;
  return { ...fixture, body: changes.map((change) => ({ ...release, ...change })) };
}

describe('Find the open release', () => {
  it('One open release', async () => {
    const { client, requests } = await clientFor('release/open-one');

    const release = await findOpenRelease(client, REPO);

    // The issue without a manifest and the pull request are passed over.
    expect(release).toMatchObject({
      repo: REPO,
      version: '1.4.0',
      issue: { number: 42 },
      manifest: { env: 'prod', rev: 2 },
    });
    expect(requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `GET https://api.github.com/repos/${REPO}/issues?state=open&labels=release&per_page=100`,
    ]);
  });

  it('Two open releases', async () => {
    const { client } = await clientFor('release/open-two');

    await expect(findOpenRelease(client, REPO)).rejects.toThrow(
      `More than one release is open in ${REPO}: 1.4.0 (#42), 1.5.0 (#57). Pick one with --version.`,
    );
  });

  it('Two open releases: --version picks one', async () => {
    const { client } = await clientFor('release/open-two');

    await expect(findOpenRelease(client, REPO, { version: '1.5.0' })).resolves.toMatchObject({
      version: '1.5.0',
      issue: { number: 57 },
    });
  });

  it('names both issues when two are open for one version', async () => {
    const { client } = await clientFor(withIssue({ number: 42 }, { number: 43 }));

    await expect(findOpenRelease(client, REPO, { version: '1.4.0' })).rejects.toThrow(
      '1.4.0 (#42), 1.4.0 (#43). Close the duplicates.',
    );
  });

  it('refuses a version that is not open', async () => {
    const { client } = await clientFor('release/open-one');

    const error = await findOpenRelease(client, REPO, { version: '2.0.0' }).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(NoOpenReleaseError);
    expect((error as Error).message).toBe(`No open release 2.0.0 in ${REPO}`);
  });

  it('says no release is open when there is none', async () => {
    const { client } = await clientFor('release/open-none');

    await expect(findOpenRelease(client, REPO)).rejects.toThrow(`No release is open in ${REPO}`);
  });

  it('throws on a damaged manifest rather than passing the issue over', async () => {
    const { client } = await clientFor(withIssue({ body: '<!-- mishka:manifest {"v":1' }));

    await expect(findOpenRelease(client, REPO)).rejects.toBeInstanceOf(ManifestCorruptError);
  });
});

describe('Find the open release by its issue number', () => {
  it('picks that issue when several are open', async () => {
    const { client } = await clientFor('release/open-two');

    await expect(findOpenRelease(client, REPO, { number: 57 })).resolves.toMatchObject({
      version: '1.5.0',
      issue: { number: 57 },
    });
  });

  it('finds none for a number that is not an open release', async () => {
    const { client } = await clientFor('release/open-two');

    await expect(findOpenRelease(client, REPO, { number: 7 })).rejects.toThrow(
      `No release is open in ${REPO}#7`,
    );
  });
});
