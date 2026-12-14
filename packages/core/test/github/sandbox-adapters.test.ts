import { describe, expect, it } from 'vitest';
import { createGitHubClient } from '../../src/index.js';
import {
  sameWorkflowPermissions,
  setRepoWorkflowPermissions,
  WRITE_AND_APPROVE,
} from '../../src/github/adapters/actions-settings.js';
import {
  createBlob,
  createCommit,
  createTree,
  deleteBranch,
  deleteTag,
  listTags,
  setBranch,
} from '../../src/github/adapters/git-data.js';
import {
  closeIssueAsNotPlanned,
  listOpenIssueNumbers,
} from '../../src/github/adapters/open-issues.js';
import {
  getOrganization,
  getOrgWorkflowPermissions,
  setOrgWorkflowPermissions,
} from '../../src/github/adapters/orgs.js';
import {
  addToProject,
  createOrgProject,
  linkRepoToProject,
  listOrgProjects,
  setStatusOptions,
} from '../../src/github/adapters/projects.js';
import {
  closePull,
  createPull,
  findPullsByBranch,
  mergePull,
} from '../../src/github/adapters/pull-requests.js';
import {
  createEnvironment,
  createPublicRepo,
  createRuleset,
  ensureTopics,
  findRuleset,
  listEnvironments,
  updateRuleset,
} from '../../src/github/adapters/repo-settings.js';
import { viewerIdentity } from '../../src/github/adapters/users.js';

interface Canned {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** Answers each `METHOD /path` with a canned reply and records what was sent. */
async function recorded(replies: Record<string, Canned | Canned[]>) {
  const sent: { request: string; body: unknown }[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const request = `${init?.method ?? 'GET'} ${decodeURIComponent(url.pathname)}`;
    sent.push({ request, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const found = replies[request];
    const reply = Array.isArray(found) ? found.shift() : found;
    if (!reply) throw new Error(`no reply for ${request}`);
    const response = new Response(reply.status === 204 ? null : JSON.stringify(reply.body ?? {}), {
      status: reply.status ?? 200,
      headers: { 'content-type': 'application/json', ...reply.headers },
    });
    return Object.defineProperty(response, 'url', { value: String(input) });
  };
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch,
    throttle: false,
  });
  return { client, sent };
}

const REPO = 'acme/demo-api';
const NOT_FOUND = { status: 404, body: { message: 'Not Found' } };

describe('sandbox adapters', () => {
  it('reads an organization, and says when there is none', async () => {
    const { client } = await recorded({
      'GET /orgs/acme': { body: { login: 'acme', type: 'Organization' } },
      'GET /orgs/nobody': NOT_FOUND,
    });

    expect(await getOrganization(client, 'acme')).toEqual({ login: 'acme', type: 'Organization' });
    expect(await getOrganization(client, 'nobody')).toBeUndefined();
  });

  it('reads and sets the workflow permissions of an organization and a repo', async () => {
    const read = { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false };
    const { client, sent } = await recorded({
      'GET /orgs/acme/actions/permissions/workflow': { body: read },
      'PUT /orgs/acme/actions/permissions/workflow': { status: 204 },
      [`PUT /repos/${REPO}/actions/permissions/workflow`]: { status: 204 },
    });

    const current = await getOrgWorkflowPermissions(client, 'acme');
    await setOrgWorkflowPermissions(client, 'acme', WRITE_AND_APPROVE);
    await setRepoWorkflowPermissions(client, REPO, WRITE_AND_APPROVE);

    expect(sameWorkflowPermissions(current, WRITE_AND_APPROVE)).toBe(false);
    expect(sent.slice(1)).toEqual([
      { request: 'PUT /orgs/acme/actions/permissions/workflow', body: WRITE_AND_APPROVE },
      { request: `PUT /repos/${REPO}/actions/permissions/workflow`, body: WRITE_AND_APPROVE },
    ]);
  });

  it('creates a public repo with a first commit', async () => {
    const { client, sent } = await recorded({
      'POST /orgs/acme/repos': {
        status: 201,
        body: { full_name: REPO, node_id: 'R_1', default_branch: 'main', private: false },
      },
    });

    const created = await createPublicRepo(client, {
      org: 'acme',
      name: 'demo-api',
      description: 'D',
    });

    expect(created).toEqual({
      fullName: REPO,
      nodeId: 'R_1',
      defaultBranch: 'main',
      private: false,
    });
    expect(sent[0]!.body).toEqual({
      name: 'demo-api',
      description: 'D',
      private: false,
      auto_init: true,
      has_issues: true,
    });
  });

  it('adds only the topics that are missing', async () => {
    const { client, sent } = await recorded({
      [`GET /repos/${REPO}/topics`]: [
        { body: { names: ['mishka-sandbox'] } },
        { body: { names: ['mishka-sandbox', 'mishka-releases'] } },
      ],
      [`PUT /repos/${REPO}/topics`]: { body: {} },
    });

    expect(
      await ensureTopics(client, { repo: REPO, topics: ['mishka-sandbox', 'mishka-releases'] }),
    ).toBe(true);
    expect(await ensureTopics(client, { repo: REPO, topics: ['mishka-releases'] })).toBe(false);

    expect(sent.filter(({ request }) => request.startsWith('PUT'))).toEqual([
      {
        request: `PUT /repos/${REPO}/topics`,
        body: { names: ['mishka-sandbox', 'mishka-releases'] },
      },
    ]);
  });

  it('lists and creates environments', async () => {
    const { client, sent } = await recorded({
      [`GET /repos/${REPO}/environments`]: {
        body: { total_count: 1, environments: [{ name: 'uat' }] },
      },
      [`PUT /repos/${REPO}/environments/prod`]: { body: { name: 'prod' } },
    });

    expect(await listEnvironments(client, REPO)).toEqual(['uat']);
    await createEnvironment(client, { repo: REPO, name: 'prod' });

    expect(sent[1]!.request).toBe(`PUT /repos/${REPO}/environments/prod`);
  });

  it('finds, creates and updates a ruleset', async () => {
    const spec = {
      name: 'r',
      target: 'branch' as const,
      enforcement: 'active' as const,
      conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
      rules: [{ type: 'deletion' }],
      bypass_actors: [
        { actor_id: 5, actor_type: 'RepositoryRole' as const, bypass_mode: 'always' as const },
      ],
    };
    const { client, sent } = await recorded({
      [`GET /repos/${REPO}/rulesets`]: { body: [{ id: 7, name: 'r' }] },
      [`GET /repos/${REPO}/rulesets/7`]: { body: { id: 7, ...spec } },
      [`POST /repos/${REPO}/rulesets`]: { status: 201, body: {} },
      [`PUT /repos/${REPO}/rulesets/7`]: { body: {} },
    });

    expect(await findRuleset(client, { repo: REPO, name: 'r' })).toMatchObject({
      id: 7,
      name: 'r',
    });
    expect(await findRuleset(client, { repo: REPO, name: 'other' })).toBeUndefined();
    await createRuleset(client, { repo: REPO, spec });
    await updateRuleset(client, { repo: REPO, id: 7, spec: { enforcement: 'disabled' } });

    expect(sent.filter(({ request }) => /^(POST|PUT)/.test(request))).toEqual([
      { request: `POST /repos/${REPO}/rulesets`, body: spec },
      { request: `PUT /repos/${REPO}/rulesets/7`, body: { enforcement: 'disabled' } },
    ]);
  });

  it('writes blobs, trees and commits with the author and dates given', async () => {
    const { client, sent } = await recorded({
      [`POST /repos/${REPO}/git/blobs`]: { status: 201, body: { sha: 'b1' } },
      [`POST /repos/${REPO}/git/trees`]: { status: 201, body: { sha: 't1' } },
      [`POST /repos/${REPO}/git/commits`]: { status: 201, body: { sha: 'c1' } },
    });
    const author = {
      name: 'Mishka Sandbox',
      email: 'sandbox@mishka.invalid',
      date: '2026-01-05T09:00:00Z',
    };

    await createBlob(client, { repo: REPO, content: 'text' });
    await createTree(client, { repo: REPO, blobs: { 'a/b.txt': 'b1' }, baseTree: 'base' });
    await createCommit(client, {
      repo: REPO,
      tree: 't1',
      parents: ['p'],
      message: 'm\n',
      author,
      committer: author,
    });

    expect(sent.map(({ body }) => body)).toEqual([
      { content: 'text', encoding: 'utf-8' },
      { base_tree: 'base', tree: [{ path: 'a/b.txt', mode: '100644', type: 'blob', sha: 'b1' }] },
      { message: 'm\n', tree: 't1', parents: ['p'], author, committer: author },
    ]);
  });

  it('creates, moves or leaves a branch, and deletes refs', async () => {
    const ref = (sha: string) => ({ body: { object: { sha } } });
    const { client, sent } = await recorded({
      [`GET /repos/${REPO}/git/ref/heads/new`]: NOT_FOUND,
      [`GET /repos/${REPO}/git/ref/heads/old`]: ref('1'),
      [`GET /repos/${REPO}/git/ref/heads/same`]: ref('2'),
      [`POST /repos/${REPO}/git/refs`]: { status: 201, body: {} },
      [`PATCH /repos/${REPO}/git/refs/heads/old`]: { body: {} },
      [`DELETE /repos/${REPO}/git/refs/heads/gone`]: {
        status: 422,
        body: { message: 'Reference does not exist' },
      },
      [`DELETE /repos/${REPO}/git/refs/tags/rel/0.1.0`]: { status: 204 },
      [`GET /repos/${REPO}/git/matching-refs/tags/rel/`]: {
        body: [{ ref: 'refs/tags/rel/0.1.0', object: { sha: '9' } }],
      },
    });

    expect(await setBranch(client, { repo: REPO, branch: 'new', sha: '2' })).toBe('created');
    expect(await setBranch(client, { repo: REPO, branch: 'old', sha: '2' })).toBe('updated');
    expect(await setBranch(client, { repo: REPO, branch: 'same', sha: '2' })).toBe('unchanged');
    await deleteTag(client, REPO, 'rel/0.1.0');
    expect(await listTags(client, { repo: REPO, prefix: 'rel/' })).toEqual([
      { name: 'rel/0.1.0', sha: '9' },
    ]);
    await expect(deleteBranch(client, REPO, 'gone')).rejects.toThrow('does not exist');

    const writes = sent.filter(({ request }) => !request.startsWith('GET'));
    expect(writes.slice(0, 2)).toEqual([
      { request: `POST /repos/${REPO}/git/refs`, body: { ref: 'refs/heads/new', sha: '2' } },
      { request: `PATCH /repos/${REPO}/git/refs/heads/old`, body: { sha: '2', force: true } },
    ]);
  });

  it('opens, merges with a merge commit, and closes pull requests', async () => {
    const pull = { number: 3, node_id: 'PR_3', state: 'closed', merged_at: '2026-01-01T00:00:00Z' };
    const { client, sent } = await recorded({
      [`POST /repos/${REPO}/pulls`]: { status: 201, body: { ...pull, merged_at: null } },
      [`PUT /repos/${REPO}/pulls/3/merge`]: { body: { merged: true } },
      [`PATCH /repos/${REPO}/pulls/4`]: { body: {} },
      [`GET /repos/${REPO}/pulls`]: { body: [pull] },
    });

    expect(
      await createPull(client, { repo: REPO, head: 'h', base: 'develop', title: 'T', body: 'B' }),
    ).toEqual({
      number: 3,
      nodeId: 'PR_3',
      merged: false,
    });
    await mergePull(client, { repo: REPO, number: 3 });
    await closePull(client, { repo: REPO, number: 4 });
    expect(await findPullsByBranch(client, { repo: REPO, branch: 'h' })).toEqual([
      { number: 3, nodeId: 'PR_3', merged: true, open: false },
    ]);

    expect(sent.map(({ request, body }) => [request, body])).toEqual([
      [`POST /repos/${REPO}/pulls`, { head: 'h', base: 'develop', title: 'T', body: 'B' }],
      [`PUT /repos/${REPO}/pulls/3/merge`, { merge_method: 'merge' }],
      [`PATCH /repos/${REPO}/pulls/4`, { state: 'closed' }],
      [`GET /repos/${REPO}/pulls`, undefined],
    ]);
  });

  it('lists open issues without pull requests, and closes one as not planned', async () => {
    const { client, sent } = await recorded({
      [`GET /repos/${REPO}/issues`]: { body: [{ number: 1 }, { number: 2, pull_request: {} }] },
      [`PATCH /repos/${REPO}/issues/1`]: { body: {} },
    });

    expect(await listOpenIssueNumbers(client, REPO)).toEqual([1]);
    await closeIssueAsNotPlanned(client, { repo: REPO, number: 1 });

    expect(sent[1]).toEqual({
      request: `PATCH /repos/${REPO}/issues/1`,
      body: { state: 'closed', state_reason: 'not_planned' },
    });
  });

  it('reads the login and scopes of the token', async () => {
    const { client } = await recorded({
      'GET /user': [
        { body: { login: 'octocat' }, headers: { 'x-oauth-scopes': 'repo, workflow' } },
        { body: { login: 'octocat' } },
      ],
    });

    expect(await viewerIdentity(client)).toEqual({
      login: 'octocat',
      scopes: ['repo', 'workflow'],
    });
    expect(await viewerIdentity(client)).toEqual({ login: 'octocat' });
  });

  describe('Projects', () => {
    const node = {
      id: 'P1',
      number: 1,
      url: 'https://github.com/orgs/acme/projects/1',
      title: 'Mishka sandbox',
      closed: false,
      field: { id: 'F1', options: [{ id: 'o1', name: 'Todo' }] },
      repositories: { nodes: [{ nameWithOwner: REPO }] },
      items: { nodes: [{ id: 'I1', content: { id: 'PR_3' }, fieldValueByName: { name: 'Todo' } }] },
    };

    it('reads the open Projects of an organization', async () => {
      const { client, sent } = await recorded({
        'POST /graphql': {
          body: {
            data: {
              organization: {
                id: 'O1',
                projectsV2: { nodes: [node, { ...node, id: 'P2', closed: true }] },
              },
            },
          },
        },
      });

      const read = await listOrgProjects(client, { org: 'acme', statusField: 'Status' });

      expect(read.orgId).toBe('O1');
      expect(read.projects).toEqual([
        {
          id: 'P1',
          number: 1,
          url: node.url,
          title: 'Mishka sandbox',
          statusField: { id: 'F1', options: [{ id: 'o1', name: 'Todo' }] },
          repos: [REPO],
          items: [{ id: 'I1', contentId: 'PR_3', status: 'Todo' }],
        },
      ]);
      expect(sent[0]!.body).toMatchObject({ variables: { org: 'acme', statusField: 'Status' } });
    });

    it('creates a Project, sets its options, links a repo and adds a pull request', async () => {
      const { client, sent } = await recorded({
        'POST /graphql': [
          { body: { data: { createProjectV2: { projectV2: node } } } },
          {
            body: {
              data: {
                updateProjectV2Field: {
                  projectV2Field: { options: [{ id: 'o9', name: 'Backlog' }] },
                },
              },
            },
          },
          { body: { data: { linkProjectV2ToRepository: { repository: { id: 'R1' } } } } },
          { body: { data: { addProjectV2ItemById: { item: { id: 'I9' } } } } },
          { body: { data: { updateProjectV2ItemFieldValue: { projectV2Item: { id: 'I9' } } } } },
        ],
      });

      await createOrgProject(client, {
        orgId: 'O1',
        title: 'Mishka sandbox',
        statusField: 'Status',
      });
      expect(await setStatusOptions(client, { fieldId: 'F1', names: ['Backlog'] })).toEqual([
        { id: 'o9', name: 'Backlog' },
      ]);
      await linkRepoToProject(client, { projectId: 'P1', repoNodeId: 'R1' });
      await addToProject(client, {
        projectId: 'P1',
        contentId: 'PR_3',
        status: { fieldId: 'F1', optionId: 'o9' },
      });

      const variables = sent.map(({ body }) => (body as { variables: unknown }).variables);
      expect(variables).toEqual([
        { orgId: 'O1', title: 'Mishka sandbox', statusField: 'Status' },
        { fieldId: 'F1', options: [{ name: 'Backlog', description: '', color: 'GRAY' }] },
        { projectId: 'P1', repoId: 'R1' },
        { projectId: 'P1', contentId: 'PR_3' },
        { projectId: 'P1', itemId: 'I9', fieldId: 'F1', optionId: 'o9' },
      ]);
    });
  });
});
