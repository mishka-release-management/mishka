import { describe, expect, it } from 'vitest';
import { createGitHubClient, listWorkflowRuns, listWorkflowRunsSince } from '../../src/index.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

const REPO = 'acme/api';
const API = `https://api.github.com/repos/${REPO}`;
const SHA = `def456${'0'.repeat(34)}`;
const UNRUN_SHA = `abc999${'0'.repeat(34)}`;

const auth = { token: async () => 'ghs_REDACTED' };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: fake.fetch });
  const calls = () => fake.requests.map(({ method, url }) => `${method} ${url}`);
  return { client, calls };
}

const listRuns = (sha: string) =>
  `GET ${API}/actions/workflows/deploy.yml/runs?head_sha=${sha}&per_page=100`;
const listDeployments = `GET ${API}/deployments?sha=${SHA}&per_page=100`;
const listStatuses = (id: number) => `GET ${API}/deployments/${id}/statuses?per_page=100`;

describe('Workflow runs', () => {
  it('Runs for a SHA', async () => {
    const { client, calls } = await clientFor(
      'runs/runs',
      'runs/deployments',
      'runs/statuses-prod',
      'runs/statuses-uat',
    );

    const runs = await listWorkflowRuns(client, { repo: REPO, workflow: 'deploy.yml', sha: SHA });

    expect(runs).toEqual([
      {
        id: 5002,
        url: 'https://github.com/acme/api/actions/runs/5002',
        status: 'completed',
        conclusion: 'failure',
        environment: 'prod',
        createdAt: '2026-12-02T09:00:00Z',
        updatedAt: '2026-12-02T09:04:00Z',
        runStartedAt: '2026-12-02T09:00:05Z',
      },
      {
        id: 5001,
        url: 'https://github.com/acme/api/actions/runs/5001',
        status: 'completed',
        conclusion: 'success',
        // Its latest status is `inactive`, with no link; the one before names the run.
        environment: 'uat',
        createdAt: '2026-12-01T10:00:00Z',
        updatedAt: '2026-12-01T10:05:00Z',
        runStartedAt: '2026-12-01T10:00:05Z',
      },
    ]);
    expect(calls()).toEqual([listRuns(SHA), listDeployments, listStatuses(802), listStatuses(801)]);
  });

  it('Run environment unknown', async () => {
    const { client } = await clientFor('runs/runs', 'runs/deployments-empty');

    const runs = await listWorkflowRuns(client, { repo: REPO, workflow: 'deploy.yml', sha: SHA });

    expect(runs.map(({ id, environment }) => ({ id, environment }))).toEqual([
      { id: 5002, environment: null },
      { id: 5001, environment: null },
    ]);
  });

  it('No runs', async () => {
    const { client, calls } = await clientFor('runs/runs-empty');

    const runs = await listWorkflowRuns(client, {
      repo: REPO,
      workflow: 'deploy.yml',
      sha: UNRUN_SHA,
    });

    expect(runs).toEqual([]);
    expect(calls()).toEqual([listRuns(UNRUN_SHA)]);
  });

  it('follows every page of runs', async () => {
    const first = loadFixture('runs/runs');
    const next = `${API}/actions/workflows/deploy.yml/runs?page=2`;
    const { client, calls } = await clientFor(
      { ...first, headers: { ...first.headers, link: `<${next}>; rel="next"` } },
      'runs/runs',
      'runs/deployments-empty',
    );

    const runs = await listWorkflowRuns(client, { repo: REPO, workflow: 'deploy.yml', sha: SHA });

    expect(runs).toHaveLength(4);
    expect(calls()).toEqual([listRuns(SHA), `GET ${next}`, listDeployments]);
  });
});

describe('Runs since a time', () => {
  it('Runs of several SHAs', async () => {
    const { client, calls } = await clientFor(
      'runs/runs-since',
      'runs/deployments-abc999',
      'runs/statuses-abc999',
      'runs/deployments',
      'runs/statuses-prod',
      'runs/statuses-uat',
    );

    const runs = await listWorkflowRunsSince(client, {
      repo: REPO,
      workflow: 'deploy.yml',
      since: '2026-12-01T09:00:00.500Z',
    });

    expect(runs.map(({ id, headSha, environment }) => ({ id, headSha, environment }))).toEqual([
      { id: 5003, headSha: UNRUN_SHA, environment: 'uat' },
      { id: 5001, headSha: SHA, environment: 'uat' },
    ]);
    expect(calls()[0]).toBe(
      `GET ${API}/actions/workflows/deploy.yml/runs?created=%3E%3D2026-12-01T09%3A00%3A00Z&per_page=100`,
    );
    expect(calls()).toHaveLength(6);
  });

  it('looks up each commit once', async () => {
    const { client, calls } = await clientFor(
      'runs/runs',
      'runs/deployments',
      'runs/statuses-prod',
      'runs/statuses-uat',
    );

    const runs = await listWorkflowRunsSince(client, {
      repo: REPO,
      workflow: 'deploy.yml',
      since: '2026-12-01T00:00:00Z',
    });

    expect(runs.map(({ headSha }) => headSha)).toEqual([SHA, SHA]);
    expect(calls()).toHaveLength(4);
  });
});
