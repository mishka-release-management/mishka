import { EventEmitter } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGitHub, META } from '../../core/test/helpers/fake-github.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import { publish } from './checkout.js';

const CONFIG = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
prechecks:
  - { id: feature-flags, type: command, run: node hook.mjs, label: Feature flags }
`;

const HOOKS = `
version: 1
prechecks: [feature-flags]
`;

/** Answers at once when `go` exists; until then it says it has started, and waits. */
const HOOK = `
import { existsSync, writeFileSync } from 'node:fs';
if (existsSync('go')) console.log(JSON.stringify({ status: 'pass', summary: 'ok' }));
else {
  writeFileSync('started', String(process.pid));
  setTimeout(() => {}, 30_000);
}
`;

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-open-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  await writeFile(join(cwd, 'hook.mjs'), HOOK);
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** `mishka <argv>` in the meta repo's directory, against a GitHub that remembers. */
function mishka(
  github: ReturnType<typeof fakeGitHub>,
  argv: string[],
  signals: EventEmitter = new EventEmitter(),
) {
  let stdout = '';
  let stderr = '';
  publish(cwd, github);
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    signals,
    originRepo: async () => META,
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) =>
      createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        logger,
        fetch: github.fetch,
        throttle: false,
      }),
  });
  return run(argv, context).then((code) => ({ code, stdout, stderr }));
}

describe('mishka open', () => {
  it('Open a release', async () => {
    const github = fakeGitHub();

    const result = await mishka(github, ['open', '1.4.0']);

    expect(result).toMatchObject({ code: 0 });
    expect(result.stdout).toContain(`Release 1.4.0 is open: https://github.com/${META}/issues/1`);
    expect(result.stdout).toContain('✓ link-sub-issues');
    expect(github.issues).toHaveLength(4);
  });

  it('prints the issue numbers and operations with --json', async () => {
    const result = await mishka(fakeGitHub(), ['open', '1.4.0', '--json']);

    expect(JSON.parse(result.stdout)).toMatchObject({
      issue: { number: 1 },
      subIssues: { prechecks: 2, deploy: 3, testing: 4 },
      operations: expect.arrayContaining([{ name: 'create-parent', status: 'done' }]),
    });
  });

  it('Dry run shows commands', async () => {
    const central = await readFile(join(cwd, 'mishka.yml'), 'utf8');
    await writeFile(
      join(cwd, 'mishka.yml'),
      `${central}  - { id: audit, type: command, run: node audit.mjs, label: Audit, repos: [api, worker] }\n` +
        `  - { id: idle, type: command, run: node idle.mjs, label: Idle }\n`,
    );
    const github = fakeGitHub({ repoFiles: { worker: HOOKS } });

    for (const argv of [['--dry-run'], ['--dry-run', '--json']]) {
      const result = await mishka(github, ['open', '1.4.0', ...argv]);

      expect(result).toMatchObject({ code: 0 });
      // "idle" runs for no repo, so it is not listed.
      expect(JSON.parse(result.stdout).commands).toEqual([
        { id: 'feature-flags', label: 'Feature flags', run: 'node hook.mjs', repos: ['worker'] },
        { id: 'audit', label: 'Audit', run: 'node audit.mjs', repos: ['api', 'worker'] },
      ]);
    }
    expect(github.writes).toEqual([]);
    expect(existsSync(join(cwd, 'started'))).toBe(false);
  });

  it('Dry run writes nothing', async () => {
    const github = fakeGitHub({ repoFiles: { api: HOOKS } });

    const result = await mishka(github, ['open', '1.4.0', '--dry-run']);

    expect(result).toMatchObject({ code: 0 });
    expect(github.writes).toEqual([]);
    expect(existsSync(join(cwd, 'started'))).toBe(false);
    const plan = JSON.parse(result.stdout);
    expect(plan).toMatchObject({
      version: '1.4.0',
      releaseId: 'rel/1.4.0',
      manifest: { rev: 1, env: 'uat' },
      prechecks: [
        { repo: 'api', wouldRun: ['Feature flags'] },
        { repo: 'worker', wouldRun: [] },
      ],
    });
    expect(plan.operations.map(({ name }: { name: string }) => name)).toEqual([
      'create-parent',
      'post-release-opened',
      'post-manifest-revised',
      'tag-rc',
      'run-hook-prechecks',
      'create-prechecks',
      'create-deploy',
      'create-testing',
      'link-sub-issues',
    ]);
  });

  it('Release already open', async () => {
    const github = fakeGitHub();
    await mishka(github, ['open', '1.4.0']);
    github.writes.length = 0;

    const result = await mishka(github, ['open', '1.4.0']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`https://github.com/${META}/issues/1`);
    expect(github.writes).toEqual([]);
  });

  it('Partial failure', async () => {
    const github = fakeGitHub();
    github.failures.when = (_method, _path, body) =>
      (body as { title?: string }).title === 'Release 1.4.0: Testing';

    const failed = await mishka(github, ['open', '1.4.0']);

    expect(failed.code).toBe(2);
    expect(failed.stderr).toContain('Failed at create-testing: ');
    expect(failed.stderr).toContain('Run "mishka open 1.4.0 --resume" to finish.');

    github.failures.when = undefined;
    const resumed = await mishka(github, ['open', '1.4.0', '--resume']);

    expect(resumed.code).toBe(0);
    expect(github.issues).toHaveLength(4);
  });

  it('keeps the frozen SHAs when a branch has moved before --resume', async () => {
    const github = fakeGitHub();
    github.failures.when = (_method, path) => path.endsWith('/sub_issues');
    await mishka(github, ['open', '1.4.0']);
    github.failures.when = undefined;
    const before = github.issues[0]!.body.split('\n')[0];
    github.heads['api'] = 'e'.repeat(40);

    const resumed = await mishka(github, ['open', '1.4.0', '--resume']);

    expect(resumed.code).toBe(0);
    expect(github.issues[0]!.body.split('\n')[0]).toBe(before);
    expect(github.issues.at(-1)!.body).not.toContain('eeeeeee');
  });

  it('Interrupted while a hook runs', async () => {
    const github = fakeGitHub({ repoFiles: { api: HOOKS } });
    const signals = new EventEmitter();
    const running = mishka(github, ['open', '1.4.0'], signals);
    const started = join(cwd, 'started');
    await vi.waitFor(() => expect(readFileSync(started, 'utf8')).not.toBe(''), {
      timeout: 10_000,
    });

    signals.emit('SIGINT');
    const result = await running;

    expect(result.code).toBe(130);
    expect(result.stderr).toContain('Run "mishka open 1.4.0 --resume" to finish.');
    const pid = Number(readFileSync(started, 'utf8'));
    expect(() => process.kill(pid, 0)).toThrow();
    expect(github.issues.map(({ title }) => title)).toEqual(['Release 1.4.0']);
    expect(signals.listenerCount('SIGINT')).toBe(0);

    await writeFile(join(cwd, 'go'), '');
    const resumed = await mishka(github, ['open', '1.4.0', '--resume']);

    expect(resumed.code).toBe(0);
    expect(github.issues).toHaveLength(4);
    expect(github.issues[1]!.body).toContain('Feature flags');
  }, 20_000);

  it('refuses a version that is not one', async () => {
    const github = fakeGitHub();

    const result = await mishka(github, ['open', 'v1.4']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('is not a version');
  });

  it('writes nothing for a user who is not a release owner', async () => {
    const github = fakeGitHub();
    await writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('@octocat', '@someone-else'));

    const result = await mishka(github, ['open', '1.4.0']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });
});
