import { describe, expect, it } from 'vitest';
import {
  applySandbox,
  planSandbox,
  SandboxError,
  type SandboxPlan,
} from '../../src/sandbox/index.js';
import { fakeSandboxGitHub, type FakeSandboxGitHub } from '../helpers/fake-sandbox-github.js';

const OWNER = 'octocat';
const SERVICES = ['demo-api', 'demo-web', 'demo-worker'];
const REPOS = ['demo-meta', ...SERVICES];

async function plan(fake: FakeSandboxGitHub, options: { reset?: boolean } = {}) {
  return planSandbox(await fake.client(), {
    org: fake.org,
    owner: OWNER,
    sleep: async () => {},
    ...options,
  });
}

/** Plans and applies, as `mishka-sandbox init` does. */
async function init(fake: FakeSandboxGitHub, options: { reset?: boolean } = {}) {
  const client = await fake.client();
  const planned = await plan(fake, options);
  const lines: string[] = [];
  await applySandbox(client, planned, ({ step }) => lines.push(step.done));
  return { plan: planned, lines };
}

const descriptions = (planned: SandboxPlan) => planned.steps.map(({ description }) => description);

/** A release that opened, tagged and closed: work on develop, a tag, an issue, an open pull request. */
function releaseHappened(fake: FakeSandboxGitHub) {
  fake.commit('demo-api', 'develop', { 'src/new.js': 'export {};\n' }, 'Work after the release');
  fake.commit('demo-api', 'main', { 'src/released.js': 'export {};\n' }, 'Release merge');
  fake.tag('demo-api', 'rel/0.1.0', 'main');
  fake.tag('demo-web', 'rel/0.1.0', 'main');
  fake.openIssue('demo-meta', 'Release 0.1.0');
  fake.openPull('demo-web', 'fix/typo', 'develop', { 'README.md': 'typo fixed\n' });
  fake.commit('demo-worker', 'scratch', {}, 'A stray branch').valueOf();
}

describe('mishka-sandbox init', () => {
  it('Repositories exist with the expected shape', async () => {
    const fake = fakeSandboxGitHub();

    await init(fake);

    expect([...fake.repos.keys()].sort()).toEqual([...REPOS].sort());
    for (const name of REPOS) {
      expect(fake.repo(name).topics).toContain('mishka-sandbox');
    }
    expect(fake.repo('demo-meta').topics).toContain('mishka-releases');
    expect(Object.keys(fake.branches('demo-meta'))).toEqual(['main']);
    expect(fake.repo('demo-meta').defaultBranch).toBe('main');

    for (const name of SERVICES) {
      const repo = fake.repo(name);
      expect(repo.defaultBranch).toBe('develop');
      expect(Object.keys(fake.branches(name)).sort()).toEqual(['develop', 'main']);
      expect(fake.branches(name)['develop']).not.toBe(fake.branches(name)['main']);
      expect([...repo.environments].sort()).toEqual(['prod', 'uat']);
      const files = Object.keys(fake.files(name, 'develop')!);
      expect(files).toEqual(
        expect.arrayContaining([
          '.github/workflows/ci.yml',
          '.github/workflows/deploy.yml',
          '.mishka.yml',
        ]),
      );
    }
    expect(fake.files('demo-api', 'main')).toHaveProperty('package.json');
    expect(fake.files('demo-web', 'main')).toHaveProperty('check.sh');
    expect(fake.files('demo-worker', 'main')).toHaveProperty('worker/retry.py');
    const config = fake.files('demo-meta', 'main')!['mishka.yml']!;
    expect(config).toContain('@octocat');
    expect(config).toContain(`repo: ${fake.org}/demo-api`);
  });

  it('Repository settings', async () => {
    const fake = fakeSandboxGitHub();

    await init(fake);

    for (const name of SERVICES) {
      const [ruleset, ...others] = fake.repo(name).rulesets as unknown as {
        enforcement: string;
        conditions: { ref_name: { include: string[] } };
        rules: { type: string; parameters?: { required_approving_review_count: number } }[];
        bypass_actors: { actor_id: number; actor_type: string; bypass_mode: string }[];
      }[];
      expect(others).toEqual([]);
      expect(ruleset).toMatchObject({
        enforcement: 'active',
        conditions: { ref_name: { include: ['refs/heads/main'] } },
        bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
      });
      expect(ruleset!.rules.map(({ type }) => type)).toEqual([
        'pull_request',
        'non_fast_forward',
        'deletion',
      ]);
      expect(ruleset!.rules[0]!.parameters?.required_approving_review_count).toBe(0);
    }
    for (const name of REPOS) {
      expect(fake.repo(name).permissions).toEqual({
        default_workflow_permissions: 'write',
        can_approve_pull_request_reviews: true,
      });
    }
    expect(fake.orgPermissions).toEqual({
      default_workflow_permissions: 'write',
      can_approve_pull_request_reviews: true,
    });
  });

  it('Project board', async () => {
    const fake = fakeSandboxGitHub();

    const { plan: planned } = await init(fake);

    const project = fake.project!;
    expect(project.title).toBe('Mishka sandbox');
    expect(project.field.options.map(({ name }) => name)).toEqual([
      'Backlog',
      'In progress',
      'Ready for release',
      'Released',
    ]);
    expect(project.repos.sort()).toEqual(REPOS.map((name) => `${fake.org}/${name}`).sort());
    const seeded = SERVICES.flatMap((name) => fake.pulls(name).map((pull) => pull.nodeId));
    expect(project.items.map(({ contentId }) => contentId).sort()).toEqual(seeded.sort());
    expect(project.items.map(({ status }) => status)).toEqual([
      'Ready for release',
      'Ready for release',
      'Ready for release',
    ]);
    expect(planned.links.project).toBe(`https://github.com/orgs/${fake.org}/projects/1`);
  });

  it('Project board: a failing options edit warns and goes on', async () => {
    const fake = fakeSandboxGitHub({ failStatusOptions: true });
    const client = await fake.client();
    const warnings: string[] = [];

    await applySandbox(client, await plan(fake), ({ warning }) => {
      if (warning) warnings.push(warning);
    });

    expect(warnings.join('\n')).toContain('Could not set the Status options');
    expect(fake.project!.field.options.map(({ name }) => name)).toEqual([
      'Todo',
      'In Progress',
      'Done',
    ]);
    expect(fake.project!.items).toHaveLength(3);
    expect(fake.pulls('demo-api')[0]!.merged).toBe(true);
  });

  it('Seeded scenario', async () => {
    const fake = fakeSandboxGitHub();

    await init(fake);

    const api = (ref: string) => fake.files('demo-api', ref)!;
    expect(api('develop')).toHaveProperty(['db/migrations/0003_orders_index.sql']);
    expect(api('main')).not.toHaveProperty(['db/migrations/0003_orders_index.sql']);
    expect(fake.pulls('demo-api')).toMatchObject([{ base: 'develop', merged: true }]);

    expect(fake.files('demo-web', 'develop')!['.env.example']).toContain('FEATURE_CHECKOUT_V2=');
    expect(fake.files('demo-web', 'main')!['.env.example']).not.toContain('FEATURE_CHECKOUT_V2');
    expect(fake.pulls('demo-web')).toMatchObject([{ base: 'develop', merged: true }]);

    expect(fake.files('demo-worker', 'main')!['worker/retry.py']).toContain('= 30');
    expect(fake.files('demo-worker', 'develop')!['worker/retry.py']).toContain('= 5');
    expect(fake.pulls('demo-worker')).toMatchObject([{ base: 'main', merged: true }]);
    // The hotfix commit is on main and not on develop.
    const worker = fake.repo('demo-worker');
    const reachable = (from: string) => {
      const seen = new Set<string>();
      const stack = [from];
      while (stack.length) {
        const sha = stack.pop()!;
        if (seen.has(sha)) continue;
        seen.add(sha);
        stack.push(...worker.commits.get(sha)!.parents);
      }
      return seen;
    };
    const onMain = reachable(fake.branches('demo-worker')['main']!);
    const onDevelop = reachable(fake.branches('demo-worker')['develop']!);
    expect([...onMain].filter((sha) => !onDevelop.has(sha)).length).toBeGreaterThan(0);

    expect(fake.issues('demo-meta').filter(({ state }) => state === 'open')).toEqual([]);
    // The seeded pull requests' branches are gone once merged.
    expect(Object.keys(fake.branches('demo-api')).sort()).toEqual(['develop', 'main']);
  });

  it('Safe to run twice', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    fake.clearRequests();

    const second = await init(fake);

    expect(second.plan.steps).toEqual([]);
    expect(second.lines).toEqual([]);
    expect(fake.writes()).toEqual([]);
    expect(second.plan.notes).toEqual([]);
  });

  it('Release in progress is kept', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    releaseHappened(fake);
    const before = {
      branches: fake.branches('demo-api'),
      tags: fake.tags('demo-api'),
      issues: structuredClone(fake.issues('demo-meta')),
      pulls: structuredClone(fake.pulls('demo-web')),
    };
    fake.clearRequests();

    const second = await init(fake);

    expect(fake.writes()).toEqual([]);
    expect(fake.branches('demo-api')).toEqual(before.branches);
    expect(fake.tags('demo-api')).toEqual(before.tags);
    expect(fake.issues('demo-meta')).toEqual(before.issues);
    expect(fake.pulls('demo-web')).toEqual(before.pulls);
    expect(second.plan.notes.join('\n')).toContain('demo-api: develop has moved on');
    expect(second.plan.notes.join('\n')).toContain('--reset');
  });

  it('Reset to the seeded scenario', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    const seededFiles = {
      main: fake.files('demo-api', 'main'),
      develop: fake.files('demo-api', 'develop'),
    };
    releaseHappened(fake);

    const { lines } = await init(fake, { reset: true });

    for (const name of SERVICES) {
      expect(Object.keys(fake.branches(name)).sort()).toEqual(['develop', 'main']);
      expect(fake.tags(name).filter((tag) => tag.startsWith('rel/'))).toEqual([]);
    }
    expect(fake.files('demo-api', 'main')).toEqual(seededFiles.main);
    expect(fake.files('demo-api', 'develop')).toEqual(seededFiles.develop);
    expect(fake.issues('demo-meta').filter(({ state }) => state === 'open')).toEqual([]);
    expect(fake.issues('demo-meta')[0]).toMatchObject({
      state: 'closed',
      stateReason: 'not_planned',
    });
    expect(fake.pulls('demo-web').filter(({ state }) => state === 'open')).toEqual([]);
    expect(fake.pulls('demo-web').find(({ head }) => head === 'fix/typo')).toMatchObject({
      state: 'closed',
      merged: false,
    });
    // The seeded pull requests are merged again, as new ones.
    for (const name of SERVICES) {
      expect(fake.pulls(name).filter(({ merged }) => merged)).toHaveLength(
        name === 'demo-api' || name === 'demo-web' || name === 'demo-worker' ? 2 : 0,
      );
    }
    expect(lines.some((line) => line.startsWith('closed issue'))).toBe(true);
    expect(lines).toContain('deleted tag rel/0.1.0 of demo-api');
    expect(lines).toContain('deleted branch scratch of demo-worker');
    // Nothing was ever deleted but refs, and no repository.
    expect(fake.repos.size).toBe(4);
  });

  it('Reset twice', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    releaseHappened(fake);
    await init(fake, { reset: true });
    const first = Object.fromEntries(
      SERVICES.flatMap((name) =>
        ['main', 'develop'].map((branch) => [`${name}:${branch}`, fake.files(name, branch)]),
      ),
    );
    fake.clearRequests();

    await init(fake, { reset: true });

    const second = Object.fromEntries(
      SERVICES.flatMap((name) =>
        ['main', 'develop'].map((branch) => [`${name}:${branch}`, fake.files(name, branch)]),
      ),
    );
    expect(second).toEqual(first);
    for (const name of SERVICES) {
      expect(Object.keys(fake.branches(name)).sort()).toEqual(['develop', 'main']);
      expect(fake.pulls(name).filter(({ state }) => state === 'open')).toEqual([]);
    }
  });

  it('Reset works when a ruleset refuses to let main be rewound', async () => {
    const fake = fakeSandboxGitHub({ blockForcePushToMain: true });
    await init(fake);
    releaseHappened(fake);
    fake.clearRequests();

    await init(fake, { reset: true });

    // Off while a main is rewound, and on again after: demo-api's and demo-worker's.
    const toggles = fake
      .writes()
      .filter(({ method, path }) => method === 'PUT' && path.includes('/rulesets/'));
    expect(toggles.map(({ body }) => (body as { enforcement: string }).enforcement)).toEqual([
      'disabled',
      'active',
      'disabled',
      'active',
    ]);
    expect(fake.files('demo-api', 'main')).not.toHaveProperty(['src/released.js']);
    expect(fake.repo('demo-api').rulesets[0]!['enforcement']).toBe('active');
  });

  it('Reset says loudly when a ruleset cannot be turned back on', async () => {
    const fake = fakeSandboxGitHub({ blockForcePushToMain: true, failRulesetRestore: true });
    await init(fake);
    releaseHappened(fake);

    await expect(init(fake, { reset: true })).rejects.toThrow(
      /ruleset of acme-sandbox\/demo-api was turned off to rewind main and could NOT be turned back on/,
    );
  });

  it('Release in progress is kept: a moved base branch is not seeded again', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    // The hotfix's line changed on main during a release: the seed's text is gone from it.
    fake.commit('demo-worker', 'main', { 'worker/retry.py': 'RETRY_TIMEOUT_SECONDS = 60\n' });
    fake.clearRequests();

    const second = await init(fake);

    expect(fake.writes()).toEqual([]);
    expect(second.plan.notes.join('\n')).toMatch(/demo-worker: main has moved on/);
  });

  it('Release in progress is kept: a default branch the user chose is not deleted', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    fake.commit('demo-api', 'release/0.1.0', { 'notes.md': 'notes\n' });
    fake.repo('demo-api').defaultBranch = 'release/0.1.0';

    await init(fake);

    expect(fake.repo('demo-api').defaultBranch).toBe('develop');
    expect(fake.branches('demo-api')).toHaveProperty(['release/0.1.0']);
  });

  it('Project board: a reset leaves one item per seeded pull request', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    await init(fake, { reset: true });
    await init(fake, { reset: true });

    // Someone else's card stays through a reset.
    fake.project!.items.push({ id: 'PVTI_other', contentId: 'I_elsewhere', status: undefined });
    await init(fake, { reset: true });

    const items = fake.project!.items.filter(({ id }) => id !== 'PVTI_other');
    expect(fake.project!.items.map(({ id }) => id)).toContain('PVTI_other');
    expect(items).toHaveLength(3);
    expect(items.every(({ status }) => status === 'Ready for release')).toBe(true);
  });

  it('Project board: changed options are put back with the seeded Status', async () => {
    const fake = fakeSandboxGitHub();
    await init(fake);
    fake.project!.field.options.push({ id: 'opt_blocked', name: 'Blocked' });

    await init(fake);

    expect(fake.project!.field.options.map(({ name }) => name)).not.toContain('Blocked');
    expect(fake.project!.items.every(({ status }) => status === 'Ready for release')).toBe(true);
  });

  it('Repositories it did not create are left alone', async () => {
    const fake = fakeSandboxGitHub();
    fake.foreignRepo('demo-api', ['something-else']);

    await expect(plan(fake)).rejects.toThrow(/acme-sandbox\/demo-api.*mishka-sandbox/);

    expect(fake.writes()).toEqual([]);
    expect([...fake.repos.keys()]).toEqual(['demo-api']);
  });

  it('Not an organization', async () => {
    for (const orgType of ['User', 'none'] as const) {
      const fake = fakeSandboxGitHub({ orgType });

      const error = await plan(fake).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(SandboxError);
      expect((error as Error).message).toContain('https://github.com/account/organizations/new');
      expect(fake.writes()).toEqual([]);
    }
  });

  it('Dry run', async () => {
    const fake = fakeSandboxGitHub();

    const empty = await plan(fake);

    // Planning is all there is to a dry run: it reads and lists.
    expect(fake.writes()).toEqual([]);
    expect(descriptions(empty)).toEqual(
      expect.arrayContaining([
        'create repo demo-meta',
        'create repo demo-api',
        'create branch develop of demo-api',
        'create ruleset on demo-web',
        'create environment uat on demo-worker',
        'create Project "Mishka sandbox"',
        'seed pull request sandbox/hotfix-retry-timeout in demo-worker',
      ]),
    );
    expect(fake.repos.size).toBe(0);

    await init(fake);
    releaseHappened(fake);
    fake.clearRequests();
    const reset = await plan(fake, { reset: true });

    expect(fake.writes()).toEqual([]);
    expect(descriptions(reset)).toEqual(
      expect.arrayContaining([
        'close issue #' + fake.issues('demo-meta')[0]!.number + ' of demo-meta',
        'delete tag rel/0.1.0 of demo-api',
        'delete branch scratch of demo-worker',
        'rewind branch develop of demo-api to the seeded history',
        'seed pull request sandbox/orders-index in demo-api',
      ]),
    );
  });
});
