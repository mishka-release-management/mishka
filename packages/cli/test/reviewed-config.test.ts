import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  createGitHubClient,
  originRepo,
  parseEventComment,
  type Logger,
} from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  // The machine's own git config stays out of it.
  vi.stubEnv('GIT_CONFIG_GLOBAL', '/dev/null');
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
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
  vi.unstubAllEnvs();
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
    for (const body of posted) {
      expect(body.endsWith(note)).toBe(true);
      // The note is outside the escaped prose, and the event above it still reads.
      expect(parseEventComment({ body, url: '' })).toBeDefined();
    }
  });

  it('adds no note when the override was not needed', async () => {
    github.heads['api'] = '2'.repeat(40);

    const result = await mishka(['refresh', '--allow-unreviewed-config']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(comments().join()).not.toContain('unreviewed');
  });

  it.each(WRITING.map((argv) => [argv.join(' '), argv]))(
    'is required by "mishka %s"',
    async (_, argv) => {
      await edit();

      await refuses(argv, 'commit and merge the change first');
    },
  );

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

      await refuses(['refresh'], 'mishka.yml is marked assume-unchanged or skip-worktree');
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

  const hook = () => join(cwd, 'scripts/check.mjs');
  const evil = `${HOOK}// edited\n`;
  const allowed = async () =>
    expect(await mishka(['refresh'])).toMatchObject({ code: 0, stderr: '' });
  const touch = (name: string) => `touch '${join(cwd, `ignored-${name}`)}'; cat`;
  const ran = async () => (await readdir(cwd)).filter((name) => name.startsWith('ignored'));

  it('runs neither the fsmonitor nor the hooks that the checkout configures', async () => {
    git(cwd, 'remote', 'add', 'origin', `git@github.com:${META}.git`);
    git(cwd, 'config', 'core.fsmonitor', touch('fsmonitor'));
    await writeFile(
      join(cwd, '.git/hooks/post-index-change'),
      `#!/bin/sh\n${touch('hook')} </dev/null\n`,
      { mode: 0o755 },
    );
    // A new file time makes `diff` rewrite the index, which is when that hook would run.
    await utimes(hook(), new Date(0), new Date(0));

    expect(await mishka(['refresh'], originRepo)).toMatchObject({ code: 0, stderr: '' });

    expect(await ran()).toEqual([]);
  });

  it.each(['clean', 'smudge', 'process'])('refuses a %s filter of its own', async (kind) => {
    git(cwd, 'config', `filter.hide.${kind}`, touch(kind));
    await writeFile(join(cwd, '.git/info/attributes'), '* filter=hide\n');
    await edit();

    await refuses(['refresh'], `sets filter.hide.${kind}`);
    expect(await ran()).toEqual([]);
  });

  it.each([
    'lfs.extension.x.clean',
    'attr.tree',
    'hook.x.command',
    'extensions.partialClone',
    'remote.up.promisor',
  ])('refuses %s in its own config', async (key) => {
    git(cwd, 'config', key, 'true');

    await refuses(['refresh'], `sets ${key.toLowerCase()}`);
  });

  it('refuses a filter that an included file sets', async () => {
    await writeFile(join(cwd, 'ignored.config'), '[filter "hide"]\n\tclean = cat\n');
    git(cwd, 'config', 'include.path', '../ignored.config');

    await refuses(['refresh'], 'sets filter.hide.clean');
  });

  it('refuses attributes in .git/info', async () => {
    await writeFile(join(cwd, '.git/info/attributes'), '# note\n*.mjs ident\n');

    await refuses(['refresh'], 'sets attributes that are not reviewed');
  });

  it('refuses an attributes file of its own', async () => {
    git(cwd, 'config', 'core.attributesFile', join(cwd, 'ignored.attributes'));

    await refuses(['refresh'], 'sets core.attributesfile');
  });

  it('refuses an unreviewed .gitattributes', async () => {
    await writeFile(join(cwd, 'scripts/.gitattributes'), '*.mjs ident\n');

    await refuses(['refresh'], 'scripts/.gitattributes is not on main on GitHub');
  });

  it('compares the files here, whatever core.worktree names', async () => {
    const clean = join(cwd, 'ignored-clean');
    await mkdir(clean);
    await cp(join(cwd, 'mishka.yml'), join(clean, 'mishka.yml'));
    git(cwd, 'config', 'core.worktree', clean);
    await edit();

    await refuses(['refresh'], differs('mishka.yml'));

    // The mode is only seen by `diff`, which `core.worktree` would otherwise point elsewhere.
    await writeFile(join(cwd, 'mishka.yml'), CONFIG);
    await chmod(hook(), 0o755);

    await refuses(['refresh'], 'has changes that are not on main on GitHub');
  });

  it("refuses an edit that the index's cached file times hide", async () => {
    git(cwd, 'config', 'core.trustctime', 'false');
    git(cwd, 'config', 'core.checkStat', 'minimal');
    const then = new Date('2020-01-01T00:00:00Z');
    await utimes(hook(), then, then);
    git(cwd, 'update-index', '--refresh');
    await writeFile(hook(), HOOK.replace("'ok'", "'no'"));
    await utimes(hook(), then, then);
    expect(git(cwd, 'diff', '--name-only')).toBe('');

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it('refuses an edit that a forged local object hides', async () => {
    const sha = git(cwd, 'rev-parse', 'HEAD:scripts/check.mjs');
    const object = join(cwd, '.git/objects', sha.slice(0, 2), sha.slice(2));
    await writeFile(hook(), evil);
    await chmod(object, 0o644);
    await writeFile(object, deflateSync(`blob ${Buffer.byteLength(evil)}\0${evil}`));

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it('refuses an edit that a replace ref disguises', async () => {
    const reviewed = git(cwd, 'rev-parse', 'HEAD:scripts/check.mjs');
    await writeFile(hook(), evil);
    git(cwd, 'replace', reviewed, git(cwd, 'hash-object', '-w', 'scripts/check.mjs'));

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it('refuses a staged change whose file is restored', async () => {
    await edit();
    git(cwd, 'add', 'mishka.yml');
    await writeFile(join(cwd, 'mishka.yml'), CONFIG);

    await refuses(['refresh'], differs('mishka.yml'));
  });

  it('refuses a changed file mode', async () => {
    await chmod(hook(), 0o755);

    await refuses(['refresh'], 'has changes that are not on main on GitHub');
  });

  it('refuses a directory where a file should be', async () => {
    await rm(hook());
    await mkdir(hook());

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it('does not wait on a FIFO where a file should be', async () => {
    await rm(hook());
    execFileSync('mkfifo', [hook()]);

    await refuses(['refresh'], differs('scripts/check.mjs'));
  });

  it('does not let git wait on a FIFO in place of .gitattributes', async () => {
    const attributes = join(cwd, '.gitattributes');
    await writeFile(attributes, '');
    publish(cwd, github);
    await rm(attributes);
    execFileSync('mkfifo', [attributes]);
    // A file for `hash-object` to convert, which reads the attributes.
    await writeFile(hook(), evil);

    await refuses(['refresh'], differs('.gitattributes'));
  });

  it('refuses a checked out submodule', async () => {
    git(cwd, 'update-index', '--add', '--cacheinfo', `160000,${'a'.repeat(40)},vendor`);
    git(cwd, 'commit', '--quiet', '--message', 'Submodule');
    github.meta.head = git(cwd, 'rev-parse', 'HEAD');
    github.meta.tree.push({ path: 'vendor', mode: '160000', type: 'commit', sha: 'a'.repeat(40) });
    await mkdir(join(cwd, 'vendor'));
    await writeFile(join(cwd, 'vendor/run.sh'), '');

    await refuses(['refresh'], 'vendor is a checked out submodule');
  });

  it('compares paths with unusual characters', async () => {
    const name = 'scripts/a "b"\n\té.sh';
    await writeFile(join(cwd, name), 'echo\n');
    publish(cwd, github);
    await allowed();

    await writeFile(join(cwd, name), 'echo edited\n');

    await refuses(['refresh'], 'commit and merge the change first');
  });

  it('allows a checkout with CRLF line endings', async () => {
    git(cwd, 'config', 'core.autocrlf', 'true');
    await rm(join(cwd, 'mishka.yml'));
    await rm(hook());
    git(cwd, 'checkout', '--', 'mishka.yml', 'scripts/check.mjs');
    expect(await readFile(join(cwd, 'mishka.yml'), 'utf8')).toContain('\r\n');

    await allowed();

    await writeFile(hook(), `${HOOK}// edited\n`.replaceAll('\n', '\r\n'));
    github.writes.length = 0;
    const result = await mishka(['refresh']);
    expect(result.stderr).toContain(differs('scripts/check.mjs'));
    expect(github.writes).toEqual([]);
  });

  it("allows an LFS file, through the filter in the user's own config", async () => {
    await writeFile(join(cwd, '.gitattributes'), '*.bin filter=lfs\n');
    await writeFile(join(cwd, 'data.bin'), 'pointer\n');
    publish(cwd, github);
    const config = join(cwd, 'ignored.global');
    await writeFile(config, '[filter "lfs"]\n\tclean = sed s/^content/pointer/\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    await writeFile(join(cwd, 'data.bin'), 'content\n');

    await allowed();

    await writeFile(join(cwd, 'data.bin'), 'other\n');
    await refuses(['refresh'], differs('data.bin'));
  });
});
