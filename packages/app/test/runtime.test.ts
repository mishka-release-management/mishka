import { generateKeyPairSync } from 'node:crypto';
import {
  appJwtAuth,
  createGitHubClient,
  serializeManifest,
  type GitHubClient,
} from '@mishka-release/core';
import { describe, expect, it, vi } from 'vitest';
import { fakeInstallation, type FakeRepo } from '../../core/test/helpers/fake-installation.js';
import { workflowRunHandler } from '../src/handlers/workflow-run.js';
import { createRuntime, keyFor, parseKey } from '../src/runtime.js';
import { captureLogger } from './helpers.js';

const central = (workflow: string | null, ...repos: string[]) => `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: prod
repos:
${repos
  .map(
    (repo, i) =>
      `  - { name: r${i}, repo: ${repo}, source: develop, target: main` +
      `${workflow ? `, deploy: { workflow: ${workflow} }` : ''} }`,
  )
  .join('\n')}
deploy_order: [${repos.map((_, i) => `r${i}`).join(', ')}]
`;

/** A release whose manifest holds `r0` only. */
const release = (number: number) => ({
  number,
  title: 'Release 1.4.0',
  body: serializeManifest({
    v: 1,
    rev: 1,
    env: 'prod',
    repos: { r0: { sha: 'a'.repeat(40), status: 'changed' } },
  }),
});

const meta = (workflow: string | null, ...repos: string[]): FakeRepo => ({
  central: central(workflow, ...(repos.length ? repos : ['acme/demo-web'])),
  issues: [release(4)],
});

async function installation(repos: Record<string, FakeRepo>) {
  const github = fakeInstallation(repos);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: github.fetch,
    throttle: false,
  });
  return { github, client };
}

async function setup(repos: Record<string, FakeRepo>) {
  const { github, client } = await installation(repos);
  const { logger, lines } = captureLogger();
  const clientFor = vi.fn(async () => client);
  const runtime = createRuntime({ clientFor, jwtClient: client, logger });
  const keys = (path = '.github/workflows/deploy.yml', action = 'completed') =>
    workflowRunHandler(runtime).keyOf(
      'workflow_run',
      {
        action,
        installation: { id: 7001 },
        repository: { full_name: 'Acme/Demo-Web' },
        workflow_run: { path },
      },
      client,
      new AbortController().signal,
    );
  return { github, client, runtime, clientFor, lines, keys };
}

describe('release keys', () => {
  it('reverses keyFor, in lower case', () => {
    expect(parseKey(keyFor('Acme/Demo-Meta', 12))).toEqual({
      metaRepo: 'acme/demo-meta',
      issueNumber: 12,
    });
  });

  it.each(['', 'acme#1', 'acme/meta', 'acme/meta#0', 'acme/meta#1x', 'a/b/c#1'])(
    'refuses %j',
    (key) => expect(() => parseKey(key)).toThrow(TypeError),
  );
});

describe('which releases a workflow run is for', () => {
  it('only those that list its repo and deploy it with that workflow', async () => {
    const { keys, github } = await setup({
      'acme/web-releases': meta('deploy.yml'),
      'acme/other-workflow': meta('ship.yml'),
      'acme/no-deploy': meta(null),
      'acme/other-repo': meta('deploy.yml', 'acme/demo-api'),
      // Gained the repo after its release opened, so the manifest does not have it.
      'acme/added-late': meta('deploy.yml', 'acme/demo-api', 'acme/demo-web'),
      'acme/demo-web': {},
      'acme/demo-api': {},
    });

    expect(await keys()).toEqual(['acme/web-releases#4']);
    expect(github.sent).not.toContain('GET /repos/acme/other-repo/issues');
  });

  it('matches a workflow that the repo file names, and a path that carries a ref', async () => {
    const repoFile = 'version: 1\ndeploy: { workflow: deploy.yml }\n';
    const { keys } = await setup({
      'acme/web-releases': meta(null),
      'acme/demo-web': { repoFile },
    });

    expect(await keys('.github/workflows/deploy.yml@main')).toEqual(['acme/web-releases#4']);
    expect(await keys('.github/workflows/old-deploy.yml')).toEqual([]);
  });

  it('asks GitHub nothing about a run that has not completed', async () => {
    const { keys, github } = await setup({ 'acme/web-releases': meta('deploy.yml') });

    expect(await keys(undefined, 'requested')).toEqual([]);
    expect(github.sent).toEqual([]);
  });
});

describe('runtime', () => {
  const REPOS = { 'acme/web-releases': meta('deploy.yml'), 'acme/demo-web': {} };

  it('keeps one index for each installation, until it is invalidated', async () => {
    const one = await installation(structuredClone(REPOS));
    const two = await installation({
      'acme/two-releases': meta('deploy.yml'),
      'acme/demo-web': {},
    });
    const clientFor = async (id: number): Promise<GitHubClient> =>
      id === 1 ? one.client : two.client;
    const runtime = createRuntime({ clientFor, jwtClient: one.client, ...captureLogger() });
    const metaRepos = async (id: number) =>
      (await (await runtime.indexFor(id)).metaRepos()).map(({ repo }) => repo);

    expect(await runtime.indexFor(1)).toBe(await runtime.indexFor(1));
    expect(await metaRepos(1)).toEqual(['acme/web-releases']);
    expect(await metaRepos(2)).toEqual(['acme/two-releases']);
    expect((await runtime.releasesFor(2, 'acme/demo-web')).map(({ key }) => key)).toEqual([
      'acme/two-releases#4',
    ]);
    expect(one.github.sent).not.toContain('GET /repos/acme/two-releases/issues');

    const before = await runtime.indexFor(1);
    runtime.invalidate(1);
    expect(await runtime.indexFor(1)).not.toBe(before);
  });

  it('tries again after an installation client could not be made', async () => {
    const { client } = await installation(structuredClone(REPOS));
    const clientFor = vi
      .fn<() => Promise<GitHubClient>>()
      .mockRejectedValueOnce(new Error('no token'))
      .mockResolvedValue(client);
    const runtime = createRuntime({ clientFor, jwtClient: client, ...captureLogger() });

    await expect(runtime.indexFor(1)).rejects.toThrow('no token');
    await expect(runtime.indexFor(1)).resolves.toBeDefined();
  });

  it('loads the config as it is now, not as the index cached it', async () => {
    const { runtime, client, github } = await setup(structuredClone(REPOS));
    const [listed] = await runtime.releasesFor(7001, 'acme/demo-web');
    github.repos['acme/web-releases']!.central = central('ship.yml', 'acme/demo-web');

    const loaded = await runtime.load(client, listed!.key);

    expect(loaded?.config.repos[0]?.deploy).toEqual({ workflow: 'ship.yml' });
    expect(loaded?.release).toMatchObject({ version: '1.4.0', issue: { number: 4 } });
    const [cached] = await (await runtime.indexFor(7001)).metaRepos();
    expect(cached?.config.repos[0]?.deploy).toEqual({ workflow: 'deploy.yml' });
  });

  it('loads the release its key names when another is open too', async () => {
    const two = { ...meta('deploy.yml'), issues: [release(4), release(9)] };
    const { runtime, client } = await setup({ 'acme/web-releases': two, 'acme/demo-web': {} });

    expect((await runtime.load(client, 'acme/web-releases#9'))?.release.issue.number).toBe(9);
  });

  it('loads nothing for a release that is no longer open', async () => {
    const { runtime, client, github } = await setup(structuredClone(REPOS));

    expect(await runtime.load(client, 'acme/web-releases#5')).toBeNull();
    expect(github.sent.filter((line) => line.includes('/contents/'))).toEqual([]);
  });

  it('asks for the bot login once, and again only after a failure', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const statuses = [500, 200, 200];
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      const status = statuses.shift()!;
      return new Response(JSON.stringify({ slug: 'mishka' }), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    });
    const jwtClient = await createGitHubClient({
      auth: appJwtAuth({ appId: '1', privateKey }),
      fetch,
      throttle: false,
    });
    const clientFor = async () => jwtClient;
    const runtime = createRuntime({ clientFor, jwtClient, ...captureLogger() });

    await expect(runtime.botLogin()).rejects.toThrow();
    expect(await Promise.all([runtime.botLogin(), runtime.botLogin()])).toEqual([
      'mishka[bot]',
      'mishka[bot]',
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
