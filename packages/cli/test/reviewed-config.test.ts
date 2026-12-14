import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, originRepo, type Logger } from '@mishka/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeGitHub, META } from '../../core/test/helpers/fake-github.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import { git, publish } from './checkout.js';

const CONFIG = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
  - name: prod
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
prechecks:
  - { id: feature-flags, type: command, run: node scripts/check.mjs, label: Feature flags }
`;

/** Leaves `ran` behind, to tell whether a command ran it. */
const HOOK = `
import { writeFileSync } from 'node:fs';
writeFileSync('ran', '');
console.log(JSON.stringify({ status: 'pass', summary: 'ok' }));
`;

const REPO_FILES = { api: 'version: 1\nprechecks: [feature-flags]\n' };

/** Every command that writes, as the scenarios would type it. */
const WRITING = [
  ['open', '1.5.0'],
  ['open', '1.4.0', '--resume'],
  ['refresh'],
  ['sync'],
  ['promote', 'prod'],
  ['waive', 'signoff', '--reason', 'No time'],
  ['close'],
  ['cancel', '--reason', 'No time'],
];

let cwd: string;
let github: ReturnType<typeof fakeGitHub>;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-reviewed-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  await writeFile(join(cwd, '.gitignore'), 'ran\nignored*\n');
  await symlink('mishka.yml', join(cwd, 'link'));
  await mkdir(join(cwd, 'scripts'));
  await writeFile(join(cwd, 'scripts/check.mjs'), HOOK);
  github = fakeGitHub({ repoFiles: REPO_FILES });
  publish(cwd, github);
  expect(await mishka(['open', '1.4.0'])).toMatchObject({ code: 0, stderr: '' });
  await rm(join(cwd, 'ran'), { force: true });
  github.writes.length = 0;
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** `mishka <argv>` in the checkout, against a GitHub that remembers. */
async function mishka(
  argv: string[],
  findOrigin: (directory: string) => Promise<string | undefined> = async () => META,
) {
  let stdout = '';
  let stderr = '';
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    originRepo: findOrigin,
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
  const code = await run(argv, context);
  return { code, stdout, stderr };
}

/** Checks out a branch at the same commit, which is still not the reviewed one to run from. */
function featureBranch() {
  git(cwd, 'checkout', '--quiet', '-b', 'feature/x');
}

const edit = () => writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('Feature flags', 'Edited'));

const comments = () => github.issues.flatMap((issue) => issue.comments.map(({ body }) => body));

/** The command refuses, having written nothing and run no hook. */
async function refuses(argv: string[], message: string) {
  const result = await mishka(argv);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain(message);
  expect(github.writes).toEqual([]);
  expect(existsSync(join(cwd, 'ran'))).toBe(false);
}

describe('Reviewed meta repo config', () => {
  it('Local edits', async () => {
    await edit();

    await refuses(
      ['refresh'],
      'differs from main on GitHub in mishka.yml: commit and merge the change first.',
    );
  });

  it('Feature branch', async () => {
    featureBranch();

    await refuses(['open', '1.5.0'], `not on main, the default branch of ${META}`);
  });

  it('Dry run', async () => {
    featureBranch();

    const result = await mishka(['open', '1.5.0', '--dry-run']);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('Warning: Unreviewed config.');
    expect(JSON.parse(result.stdout)).toMatchObject({ version: '1.5.0' });
    expect(github.writes).toEqual([]);
    expect(existsSync(join(cwd, 'ran'))).toBe(false);
  });

  it('Behind the default branch', async () => {
    github.meta.head = '1'.repeat(40);

    await refuses(['promote', 'prod'], 'run "git pull" first');
  });

  it('Override for local testing', async () => {
    featureBranch();
    github.heads['api'] = '2'.repeat(40);
    const before = comments().length;

    const result = await mishka(['refresh', '--allow-unreviewed-config']);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('Warning: Unreviewed config.');
    const posted = comments().slice(before);
    expect(posted.length).toBeGreaterThan(0);
    const note = `\n\nRan with unreviewed config at ${git(cwd, 'rev-parse', 'HEAD')}.`;
    for (const body of posted) expect(body.endsWith(note)).toBe(true);
  });

  it('adds no note when the override was not needed', async () => {
    github.heads['api'] = '2'.repeat(40);

    const result = await mishka(['refresh', '--allow-unreviewed-config']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(comments().join()).not.toContain('unreviewed');
  });

  it.each(WRITING)('is required by "%s %s"', async (...argv) => {
    await edit();

    await refuses(argv, 'commit and merge the change first');
  });

  it.each(['status', 'log'])('only warns "%s"', async (command) => {
    await edit();

    const result = await mishka([command]);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain('Warning: Unreviewed config.');
  });
});

describe('a checkout made to look reviewed', () => {
  const differs = (file: string) => `differs from main on GitHub in ${file}:`;

  it('refuses an edited hook file', async () => {
    await writeFile(join(cwd, 'scripts/check.mjs'), `${HOOK}// edited\n`);

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it.each(['--assume-unchanged', '--skip-worktree'])(
    'refuses an edit hidden by %s',
    async (flag) => {
      git(cwd, 'update-index', flag, 'mishka.yml');
      await edit();
      expect(git(cwd, 'status', '--porcelain')).toBe('');

      await refuses(['refresh'], differs('mishka.yml'));
    },
  );

  it('refuses an untracked, ignored mishka.yml', async () => {
    git(cwd, 'rm', '--quiet', '--cached', 'mishka.yml');
    await writeFile(join(cwd, '.gitignore'), 'ran\nmishka.yml\n');
    publish(cwd, github);
    expect(git(cwd, 'status', '--porcelain')).toBe('');

    await refuses(['refresh'], 'mishka.yml is not a file on main on GitHub');
  });

  it('refuses a file swapped for a link to the same content', async () => {
    await writeFile(join(cwd, 'ignored.yml'), CONFIG);
    await rm(join(cwd, 'mishka.yml'));
    await symlink('ignored.yml', join(cwd, 'mishka.yml'));

    await refuses(['refresh'], differs('mishka.yml'));
  });

  it('allows untracked files', async () => {
    await writeFile(join(cwd, 'notes.txt'), '');

    expect(await mishka(['refresh'])).toMatchObject({ code: 0, stderr: '' });
  });

  it('refuses a detached HEAD', async () => {
    git(cwd, 'checkout', '--quiet', '--detach');

    await refuses(['refresh'], 'on a detached HEAD');
  });

  it('refuses a directory that is not a git checkout', async () => {
    await rm(join(cwd, '.git'), { recursive: true, force: true });

    await refuses(['refresh'], 'Cannot read HEAD here');
  });

  it('refuses when GitHub cuts the list of files', async () => {
    const real = github.fetch;
    github.fetch = async (input, init) => {
      if (!String(input).includes('/git/trees/')) return real(input, init);
      return new Response(JSON.stringify({ truncated: true, tree: [] }), {
        headers: { 'content-type': 'application/json' },
      });
    };

    await refuses(['refresh'], 'GitHub cannot list every file');
  });

  it('runs no program that the checkout configures', async () => {
    const touch = (name: string) => `touch '${join(cwd, `ignored-${name}`)}'; cat`;
    git(cwd, 'remote', 'add', 'origin', `git@github.com:${META}.git`);
    git(cwd, 'config', 'core.fsmonitor', touch('fsmonitor'));
    git(cwd, 'config', 'filter.hide.clean', touch('clean'));
    git(cwd, 'config', 'filter.hide.smudge', touch('smudge'));
    await writeFile(join(cwd, '.git/info/attributes'), '* filter=hide\n');
    await edit();

    const result = await mishka(['refresh'], originRepo);

    expect(result.stderr).toContain(differs('mishka.yml'));
    expect((await readdir(cwd)).filter((name) => name.startsWith('ignored'))).toEqual([]);
  });
});
