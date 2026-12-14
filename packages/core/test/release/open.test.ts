import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  loadConfig,
  OpenFailedError,
  openRelease,
  parseEventComment,
  parseManifest,
  planRelease,
  readItems,
  readSection,
  ReleaseAlreadyOpenError,
  type OpenReleaseOptions,
  type ResolvedConfig,
} from '../../src/index.js';
import { getBranchHead } from '../../src/github/adapters/repos.js';
import { fakeGitHub, META, SHAS, type FakeGitHubOptions } from '../helpers/fake-github.js';

const NOW = new Date('2026-12-13T10:00:00Z');

const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - type: signoff
        approvers: ['@blaise']
  - name: prod
    gates:
      - type: signoff
        approvers: ['@blaise']
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
prechecks:
  - { id: feature-flags, type: command, run: flags.sh, label: Feature flags }
`;

const HOOKS = `
version: 1
prechecks: [feature-flags]
`;

async function setup(options: FakeGitHubOptions = {}) {
  const github = fakeGitHub(options);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: github.fetch,
    throttle: false,
  });
  const { config } = await loadConfig({
    readCentral: async () => ({ text: CENTRAL, file: 'mishka.yml' }),
    readRepoFile: async (repo) => {
      const text = options.repoFiles?.[repo.split('/')[1]!];
      return text === undefined ? null : { text, file: `${repo}:.mishka.yml` };
    },
  });
  return { github, client, config };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function open(
  { client, config }: Setup,
  options: Partial<OpenReleaseOptions> = {},
  changed: ResolvedConfig = config,
) {
  const plan = await planRelease(client, changed, { version: '1.4.0', now: NOW });
  return openRelease(client, changed, plan, { metaRepo: META, ...options });
}

/** The events on the release issue, as their headers hold them. */
const eventsOn = ({ github }: Setup) =>
  github.issues[0]!.comments.map((comment) => parseEventComment({ body: comment.body, url: '' })!);

const hookAnswers =
  (
    result: { status: 'pass' | 'fail' | 'manual'; summary: string; details?: string },
    seen: unknown[] = [],
  ): NonNullable<OpenReleaseOptions['runHook']> =>
  async (hook, input) => {
    seen.push(input);
    return { ...result, label: hook.label, durationMs: 1 };
  };

describe('mishka open', () => {
  it('Open a release', async () => {
    const github = await setup({ pulls: { api: ['Add retries'] } });

    const opened = await open(github);

    const [parent, ...subs] = github.github.issues;
    expect(parent).toMatchObject({ title: 'Release 1.4.0', labels: ['release'] });
    expect(subs.map(({ title }) => title)).toEqual([
      'Release 1.4.0: Prechecks',
      'Release 1.4.0: Deploy',
      'Release 1.4.0: Testing',
    ]);
    expect(parent!.subIssues).toEqual([2, 3, 4]);
    expect(parseManifest(parent!.body, { repo: META, number: 1 })).toEqual({
      v: 1,
      rev: 1,
      env: 'uat',
      repos: {
        api: { sha: SHAS['api'], status: 'changed' },
        worker: { sha: SHAS['worker'], status: 'changed' },
      },
    });
    expect(eventsOn(github)[0]).toMatchObject({ type: 'release.opened', version: '1.4.0' });
    expect(eventsOn(github)[1]).toMatchObject({ type: 'manifest.revised', rev: 1 });
    expect(readSection(parent!.body, 'release:summary')).toContain('**Testing:** #4');
    expect(readSection(parent!.body, 'gates:uat')).toContain('gate:uat:signoff');
    expect(parent!.body).not.toContain('gates:prod');
    expect(subs[2]!.body).toContain('Add retries');
    expect(opened.subIssues).toEqual({ prechecks: 2, deploy: 3, testing: 4 });
    // rc_tags is off, so there is no release candidate to tag.
    expect(opened.operations.filter(({ status }) => status === 'skipped')).toEqual([
      { name: 'tag-rc', status: 'skipped' },
    ]);
    expect(github.github.tags).toEqual({});
  });

  it('RC tags enabled', async () => {
    const github = await setup();
    const config = { ...github.config, release: { ...github.config.release, rc_tags: true } };

    const opened = await open(github, {}, config);

    expect(github.github.tags).toEqual({
      api: { 'rel/1.4.0-rc.1': SHAS['api'] },
      worker: { 'rel/1.4.0-rc.1': SHAS['worker'] },
    });
    expect(opened.operations).toContainEqual({ name: 'tag-rc', status: 'done' });
    expect(eventsOn(github).filter(({ type }) => type === 'tag.created')).toMatchObject([
      { repo: 'api', tag: 'rel/1.4.0-rc.1', sha: SHAS['api'] },
      { repo: 'worker', tag: 'rel/1.4.0-rc.1', sha: SHAS['worker'] },
    ]);

    github.github.writes.length = 0;
    const resumed = await open(github, { resume: true }, config);

    expect(github.github.writes).toEqual([]);
    expect(resumed.operations).toContainEqual({ name: 'tag-rc', status: 'skipped' });
  });

  it('finishes the release candidate tags when resumed after one failed', async () => {
    const github = await setup();
    const config = { ...github.config, release: { ...github.config.release, rc_tags: true } };
    github.github.failures.when = (_method, path) => path === '/repos/acme/worker/git/refs';

    await expect(open(github, {}, config)).rejects.toMatchObject({ operation: 'tag-rc' });
    github.github.failures.when = undefined;
    await open(github, { resume: true }, config);

    expect(github.github.tags['worker']).toEqual({ 'rel/1.4.0-rc.1': SHAS['worker'] });
    expect(eventsOn(github).filter(({ type }) => type === 'tag.created')).toMatchObject([
      { repo: 'api' },
      { repo: 'worker' },
    ]);
  });

  it('plans the release without writing or running anything', async () => {
    const { client, config, github } = await setup({ repoFiles: { api: HOOKS } });

    const plan = await planRelease(client, config, { version: '1.4.0', now: NOW });

    expect(github.writes).toEqual([]);
    expect(plan.manifest.repos['api']).toEqual({ sha: SHAS['api'], status: 'changed' });
    expect(plan.prechecks.map(({ repo, status }) => [repo, status])).toEqual([
      ['api', 'changed'],
      ['worker', 'changed'],
    ]);
    expect(plan.hooks).toEqual([
      { id: 'feature-flags', label: 'Feature flags', run: 'flags.sh', repos: ['api'] },
    ]);
    expect(Object.keys(plan.bodies)).toEqual(['release', 'deploy', 'testing']);
    expect(plan.operations).toHaveLength(9);
  });

  it('records an unchanged repo, and runs no hook for it', async () => {
    const github = await setup({ unchanged: ['worker'], repoFiles: { worker: HOOKS } });
    const seen: unknown[] = [];

    await open(github, { runHook: hookAnswers({ status: 'pass', summary: 'ok' }, seen) });

    expect(seen).toEqual([]);
    const { body } = github.github.issues[0]!;
    expect(parseManifest(body, { repo: META, number: 1 })!.repos['worker']!.status).toBe(
      'unchanged',
    );
  });

  it('sends a hook the contract input, and records what it says', async () => {
    const github = await setup({ repoFiles: { api: HOOKS } });
    const seen: unknown[] = [];

    await open(github, {
      runHook: hookAnswers({ status: 'pass', summary: 'All set', details: 'Two flags' }, seen),
    });

    expect(seen).toEqual([
      {
        contract: 1,
        release: { version: '1.4.0', id: 'rel/1.4.0', issue: 1 },
        stage: 'precheck',
        environment: 'uat',
        repo: { name: 'api', full_name: 'acme/api' },
        base: 'c'.repeat(40),
        head: SHAS['api'],
        manifest_rev: 1,
        changed_files: ['src/index.ts'],
      },
    ]);
    expect(eventsOn(github).at(-1)).toMatchObject({
      type: 'precheck.result',
      repo: 'api',
      check: 'Feature flags',
      details: 'Two flags',
    });
    expect(readSection(github.github.issues[1]!.body, 'precheck:api')).toContain('All set');
  });

  it('Manual hook result keeps its tick', async () => {
    const github = await setup({ repoFiles: { api: HOOKS } });

    await open(github, { runHook: hookAnswers({ status: 'manual', summary: 'Check flags' }) });

    const prechecks = github.github.issues[1]!.body;
    expect(prechecks).toMatch(
      /- \[ \] <!-- mishka:item precheck:api:hook:feature-flags [0-9a-f]{12} --> Feature flags/,
    );
    const items = readItems(readSection(prechecks, 'precheck:api')!);
    expect([...items.keys()]).toContain('precheck:api:hook:feature-flags');
  });

  it('Release already open', async () => {
    const github = await setup();
    await open(github);
    github.github.writes.length = 0;

    const again = open(github);

    await expect(again).rejects.toThrow(ReleaseAlreadyOpenError);
    await expect(again).rejects.toThrow(`https://github.com/${META}/issues/1`);
    expect(github.github.writes).toEqual([]);
  });

  it('Partial failure', async () => {
    const github = await setup({ repoFiles: { api: HOOKS } });
    const runHook = hookAnswers({ status: 'pass', summary: 'ok' });
    github.github.failures.when = (_method, _path, body) =>
      (body as { title?: string }).title === 'Release 1.4.0: Testing';

    const failed = await open(github, { runHook }).catch((error: unknown) => error);

    expect(failed).toBeInstanceOf(OpenFailedError);
    expect(failed).toMatchObject({ operation: 'create-testing', exitCode: 2 });

    github.github.failures.when = undefined;
    const comments = github.github.issues[0]!.comments.length;
    const resumed = await open(github, { resume: true, runHook });

    expect(github.github.issues.map(({ title }) => title)).toEqual([
      'Release 1.4.0',
      'Release 1.4.0: Prechecks',
      'Release 1.4.0: Deploy',
      'Release 1.4.0: Testing',
    ]);
    expect(github.github.issues[0]!.comments).toHaveLength(comments);
    expect(github.github.issues[0]!.subIssues).toEqual([2, 3, 4]);
    expect(
      resumed.operations.filter(({ status }) => status === 'done').map(({ name }) => name),
    ).toEqual(['create-testing', 'link-sub-issues']);
  });

  it('links a sub-issue that was created but not linked, rather than making another', async () => {
    const github = await setup();
    github.github.failures.when = (_method, path) => path.endsWith('/sub_issues');
    await expect(open(github)).rejects.toMatchObject({ operation: 'create-prechecks' });

    github.github.failures.when = undefined;
    await open(github, { resume: true });

    expect(github.github.titled('Release 1.4.0: Prechecks')).toHaveLength(1);
    expect(github.github.issues[0]!.subIssues).toEqual([2, 3, 4]);
  });

  it('leaves the unlinked sub-issue of an abandoned release alone', async () => {
    const github = await setup();
    github.github.failures.when = (_method, path) => path.endsWith('/sub_issues');
    await expect(open(github)).rejects.toMatchObject({ operation: 'create-prechecks' });
    // The release is closed by hand, and opened again from scratch.
    github.github.failures.when = undefined;
    github.github.issues[0]!.labels = [];

    const opened = await open(github);

    expect(opened.subIssues.prechecks).not.toBe(2);
    expect(github.github.titled('Release 1.4.0: Prechecks')).toHaveLength(2);
  });

  it('posts only the precheck results a failed run left out', async () => {
    const github = await setup();
    let posts = 0;
    // The third comment is the first precheck result; let one more through, then fail.
    github.github.failures.when = (_method, path) => path.endsWith('/comments') && ++posts > 3;
    await expect(open(github)).rejects.toMatchObject({ operation: 'run-hook-prechecks' });

    github.github.failures.when = undefined;
    await open(github, { resume: true });

    const keys = eventsOn(github).map((event) =>
      event.type === 'precheck.result' ? `${event.repo}:${event.check}` : event.type,
    );
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.filter((key) => key.startsWith('worker:')).length).toBeGreaterThan(0);
  });

  it('posts nothing once it is stopped', async () => {
    const github = await setup();
    const controller = new AbortController();
    controller.abort();

    const stopped = open(github, { signal: controller.signal });

    await expect(stopped).rejects.toMatchObject({ operation: 'create-parent' });
    expect(github.github.writes).toEqual([]);
  });

  it('keeps every sub-issue under the body limit', async () => {
    const titles = Array.from({ length: 400 }, (_, i) => `${i} ${'x'.repeat(200)}`);
    const github = await setup({ pulls: { api: titles }, repoFiles: { api: HOOKS } });

    await open(github, {
      runHook: hookAnswers({ status: 'manual', summary: 'y'.repeat(100_000) }),
    });

    const [, prechecks, , testing] = github.github.issues;
    for (const { body } of github.github.issues) expect(body.length).toBeLessThanOrEqual(60_000);
    expect(testing!.body).toMatch(
      /…and \d+ more pull requests; see the compare link: https:\/\/github\.com\/acme\/api\/compare\/main\.\.\.a{40}/,
    );
    expect(prechecks!.body).toContain('… (cut)');
    expect(prechecks!.body).toContain('mishka:item precheck:api:hook:feature-flags');
  });

  it('reads the head of a branch, and names a missing one', async () => {
    const { client } = await setup();

    await expect(getBranchHead(client, { repo: 'acme/api', branch: 'develop' })).resolves.toBe(
      SHAS['api'],
    );
    await expect(getBranchHead(client, { repo: 'acme/demo-meta', branch: 'gone' })).rejects.toThrow(
      'Branch "gone" was not found in acme/demo-meta',
    );
  });
});
