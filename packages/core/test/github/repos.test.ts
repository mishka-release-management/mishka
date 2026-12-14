import { describe, expect, it } from 'vitest';
import {
  addTopic,
  createGitHubClient,
  createRepo,
  getBranchHead,
  GitHubApiError,
  originRepo,
  parseGitHubRemote,
  viewerLogin,
} from '../../src/index.js';
import { recordingFetch } from '../helpers/record-bodies.js';
import type { Fixture } from '../helpers/fake-fetch.js';

const auth = { token: async () => 'ghs_REDACTED' };
const NEW_REPO = { org: 'acme', name: 'payments-releases', private: true };
const TOPIC = { repo: 'acme/payments-releases', topic: 'mishka-releases' };
const TOPICS = '/repos/acme/payments-releases/topics';

async function clientFor(...fixtures: (string | Fixture)[]) {
  const github = recordingFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: github.fetch });
  return { client, ...github };
}

describe('meta repo topic', () => {
  it('Tags the meta repo', async () => {
    const { client, sent, bodies } = await clientFor('repo-topics-none', 'repo-topics-tagged');

    await expect(addTopic(client, TOPIC)).resolves.toBe(true);

    expect(sent()).toEqual([`GET ${TOPICS}`, `PUT ${TOPICS}`]);
    expect(bodies[1]).toEqual({ names: ['mishka-releases'] });
  });

  it('Existing topics are kept', async () => {
    const { client, bodies } = await clientFor('repo-topics-platform', 'repo-topics-tagged');

    await addTopic(client, TOPIC);

    expect(bodies[1]).toEqual({ names: ['platform', 'mishka-releases'] });
  });

  it('writes nothing when the topic is already there', async () => {
    const { client, sent } = await clientFor('repo-topics-tagged');

    await expect(addTopic(client, TOPIC)).resolves.toBe(false);

    expect(sent()).toEqual([`GET ${TOPICS}`]);
  });
});

describe('createRepo', () => {
  it('creates a private repository in the organization', async () => {
    const { client, sent, bodies } = await clientFor('repo-not-found', 'repo-created');

    await expect(createRepo(client, NEW_REPO)).resolves.toEqual({
      fullName: 'acme/payments-releases',
      created: true,
    });

    expect(sent()).toEqual(['GET /repos/acme/payments-releases', 'POST /orgs/acme/repos']);
    expect(bodies[1]).toEqual({ name: 'payments-releases', private: true });
  });

  it('writes nothing when the repository already exists', async () => {
    const { client, sent } = await clientFor('repo-existing');

    await expect(createRepo(client, NEW_REPO)).resolves.toMatchObject({ created: false });

    expect(sent()).toEqual(['GET /repos/acme/payments-releases']);
  });

  it.each([
    ['repo-forbidden', 403, /permission to create repositories in the "acme" organization/],
    ['repo-not-found', 404, /"acme" is not an organization your token can reach/],
  ])('explains a %s refusal', async (fixture, status, message) => {
    const { client } = await clientFor('repo-not-found', fixture);

    const error = await createRepo(client, NEW_REPO).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ status, exitCode: 2, message: expect.stringMatching(message) });
  });
});

describe('viewerLogin', () => {
  it('returns the login of the token owner', async () => {
    const { client } = await clientFor('rest-user');

    await expect(viewerLogin(client)).resolves.toBe('octocat');
  });
});

describe('GitHub remotes', () => {
  it.each([
    'https://github.com/acme/api.git',
    'https://github.com/acme/api',
    'https://x-access-token:ghs_REDACTED@github.com/acme/api.git',
    'git@github.com:acme/api.git',
    'ssh://git@github.com/acme/api.git',
    'ssh://git@ssh.github.com:443/acme/api.git',
  ])('reads owner and name from %s', (url) => {
    expect(parseGitHubRemote(`${url}\n`)).toBe('acme/api');
  });

  it.each([
    'https://gitlab.com/acme/api.git',
    'https://example.com/github.com/acme/api',
    'git@github.com.evil.test:acme/api.git',
    '/srv/git/api.git',
    'https://github.com/acme',
  ])('ignores %s', (url) => {
    expect(parseGitHubRemote(url)).toBeUndefined();
  });

  it('has no repository below the root, or without git', async () => {
    const inSubdirectory = async (args: string[]) =>
      args[0] === 'rev-parse' ? 'docs/\n' : 'git@github.com:acme/api.git\n';
    const noGit = async (): Promise<string> => {
      throw new Error('not a git repository');
    };

    await expect(originRepo('/work/docs', inSubdirectory)).resolves.toBeUndefined();
    await expect(originRepo('/work', noGit)).resolves.toBeUndefined();
  });
});

describe('branch head', () => {
  it('reads the SHA at the head of a branch', async () => {
    const { client, sent } = await clientFor('branch-develop');

    await expect(getBranchHead(client, { repo: 'acme/api', branch: 'develop' })).resolves.toBe(
      '0'.repeat(40),
    );
    expect(sent()).toEqual(['GET /repos/acme/api/branches/develop']);
  });
});
