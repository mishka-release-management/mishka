/**
 * The hook workspace (#56) on its own: what it accepts from a tarball, what a hook is given, and
 * what comes back out of one. Real archives and real processes; no network and no real secret.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createGitHubClient, type HookInput } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkTar } from '../src/tar.js';
import { createHookWorkspaces, type HookWorkspacesOptions } from '../src/workspace.js';
import { captureLogger } from './helpers.js';
import { header, paxRecord, tar, tarball, type Entry } from './tar-fixture.js';

const SHA = 'f'.repeat(40);
const INPUT: HookInput = {
  contract: 1,
  release: { version: '1.4.0', id: 'rel/1.4.0', issue: 1 },
  stage: 'precheck',
  environment: 'uat',
  repo: { name: 'api', full_name: 'acme/demo-api' },
  base: 'c'.repeat(40),
  head: 'a'.repeat(40),
  manifest_rev: 2,
  changed_files: [],
};
const PASS = 'echo \'{"status":"pass","summary":"ok"}\'';
const ROOT = { name: 'top/', type: '5' };

/** Where this file's snapshots go, so that a leftover one is seen. */
let scratch: string;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'mishka-test-'));
  await mkdir(join(scratch, 'tmp'));
  vi.stubEnv('TMPDIR', join(scratch, 'tmp'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(scratch, { recursive: true, force: true });
});

const leftovers = () => readdir(join(scratch, 'tmp'));

async function workspaces(
  archive: Buffer,
  options: Partial<HookWorkspacesOptions> = {},
  env: NodeJS.ProcessEnv = {},
) {
  const sent: string[] = [];
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    throttle: false,
    fetch: async (input) => {
      const url = new URL(String(input));
      sent.push(url.pathname);
      const response = new Response(new Uint8Array(archive), {
        headers: { 'content-type': 'application/x-gzip' },
      });
      return Object.defineProperty(response, 'url', { value: String(input) });
    },
  });
  const { logger, lines } = captureLogger();
  const all = createHookWorkspaces({
    env: { PATH: process.env['PATH'], MISHKA_APP_HOOKS: 'on', ...env },
    logger,
    ...options,
  });
  const open = () => all.open(client, 'acme/demo-meta', SHA);
  return { open, sent, lines };
}

/** Runs one command in a fresh workspace of the archive. */
async function run(archive: Buffer, command = PASS, options?: Partial<HookWorkspacesOptions>) {
  const workspace = (await workspaces(archive, options)).open();
  try {
    return await workspace.runHook({ run: command, label: 'Check' }, INPUT);
  } finally {
    await workspace.close();
  }
}

describe('Hook runs from the snapshot', () => {
  it('unpacks what git archive makes, long names and all, without the top folder', async () => {
    const repo = join(scratch, 'repo');
    const long = `${'d'.repeat(90)}/${'f'.repeat(130)}.txt`;
    await mkdir(join(repo, 'scripts'), { recursive: true });
    await mkdir(join(repo, 'd'.repeat(90)));
    await writeFile(join(repo, long), 'long\n');
    await writeFile(join(repo, 'scripts/check.sh'), `#!/bin/sh\n${PASS}\n`, { mode: 0o755 });
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: repo,
        maxBuffer: 10 * 1024 * 1024,
      });
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'one');
    const archive = git('archive', '--format=tar.gz', '--prefix=acme-demo-meta-abc/', 'HEAD');

    const outcome = await run(archive, `test -f ${long} && ./scripts/check.sh`);

    expect(outcome).toMatchObject({ status: 'pass', summary: 'ok' });
    expect(await leftovers()).toEqual([]);
  });

  it('downloads a commit once, and unpacks it afresh for each run', async () => {
    const { open, sent } = await workspaces(tarball({ 'a.txt': 'a' }));
    const hook = { run: `test ! -f left-behind && touch left-behind && ${PASS}`, label: 'Check' };

    for (let i = 0; i < 2; i += 1) {
      const workspace = open();
      // What an earlier run's hook wrote is never there to be run.
      expect(await workspace.runHook(hook, INPUT)).toMatchObject({ status: 'pass' });
      await workspace.close();
    }

    expect(sent).toEqual([`/repos/acme/demo-meta/tarball/${SHA}`]);
    expect(await leftovers()).toEqual([]);
  });

  it('downloads nothing until a hook runs', async () => {
    const { open, sent } = await workspaces(tarball({}));

    await open().close();

    expect(sent).toEqual([]);
  });

  it('stops the whole process group when the run is aborted', async () => {
    const marker = join(scratch, 'outlived');
    const workspace = (await workspaces(tarball({}))).open();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 300);

    const outcome = await workspace.runHook(
      { run: `(sleep 2; touch ${marker}) & sleep 30`, label: 'Slow' },
      INPUT,
      { signal: controller.signal },
    );
    await workspace.close();
    await new Promise((done) => setTimeout(done, 2500));

    expect(outcome).toMatchObject({ status: 'fail', summary: 'stopped' });
    expect(existsSync(marker)).toBe(false);
    expect(await leftovers()).toEqual([]);
  }, 10_000);
});

describe('an archive that is refused', () => {
  const file = (name: string, more: Partial<Entry> = {}): Entry => ({
    name,
    content: 'x',
    ...more,
  });
  const pax = (key: string, value: string): Entry => ({
    name: 'pax',
    type: 'x',
    content: paxRecord(key, value),
  });
  const refused: [string, Buffer, RegExp][] = [
    ['a ../ path', tar(ROOT, file('top/../../escaped')), /segment/],
    ['a ../ path in a pax header', tar(ROOT, pax('path', '../escaped'), file('top/a')), /segment/],
    ['a ../ path in the ustar prefix', tar(ROOT, file('a', { prefix: 'top/..' })), /segment/],
    ['an absolute path', tar(file('/tmp/escaped')), /absolute/],
    ['a newline in a name', tar(ROOT, file('top/a\nb')), /control character/],
    ['a symbolic link', tar(ROOT, { name: 'top/l', type: '2', link: '/etc' }), /symbolic link/],
    ['a hard link', tar(ROOT, { name: 'top/l', type: '1', link: '/etc/passwd' }), /hard link/],
    ['a character device', tar(ROOT, { name: 'top/d', type: '3' }), /device/],
    ['a block device', tar(ROOT, { name: 'top/d', type: '4' }), /device/],
    ['a named pipe', tar(ROOT, { name: 'top/p', type: '6' }), /named pipe/],
    ['a GNU long name', tar(ROOT, { name: 'L', type: 'L', content: '../x' }), /unknown type/],
    ['a pax link target', tar(ROOT, pax('linkpath', '/etc'), file('top/a')), /record it may not/],
    ['a pax size', tar(ROOT, pax('size', '9'), file('top/a')), /record it may not/],
    ['a setuid file', tar(ROOT, file('top/a', { mode: 0o4755 })), /setuid/],
    ['a second top folder', tar(ROOT, file('other/a')), /one top folder/],
    ['a folder with content', tar({ name: 'top/', type: '5', content: 'x' }), /folder/],
    ['bytes after its end', Buffer.concat([tar(ROOT), tar(file('top/b'))]), /past its end/],
    ['no end', tar(ROOT).subarray(0, 512), /cut short/],
    ['a wrong checksum', Buffer.concat([header(ROOT).fill('z', 0, 1), tar()]), /checksum/],
  ];

  it.each(refused)('%s', async (_what, archive, why) => {
    expect(() => checkTar(archive, 100)).toThrow(why);

    await expect(run(gzipSync(archive))).rejects.toThrow(why);

    expect(await leftovers()).toEqual([]);
    expect(existsSync(join(scratch, 'escaped'))).toBe(false);
  });

  it('never follows a link out of the folder', async () => {
    await symlink(scratch, join(scratch, 'out'));
    const archive = tar(
      ROOT,
      { name: 'top/l', type: '2', link: join(scratch, 'out') },
      {
        name: 'top/l/escaped',
        content: 'x',
      },
    );

    await expect(run(gzipSync(archive))).rejects.toThrow(/symbolic link/);

    expect(existsSync(join(scratch, 'escaped'))).toBe(false);
  });

  it.each([
    ['too large a download', { compressedBytes: 10 }, /larger than 10 bytes/],
    ['too large once unpacked', { unpackedBytes: 1024 }, /larger than|Cannot create/],
    ['too many entries', { entries: 1 }, /more than 1 entries/],
  ])('%s', async (_what, limits, why) => {
    await expect(run(tarball({ 'a.txt': 'a' }), PASS, { limits })).rejects.toThrow(why);

    expect(await leftovers()).toEqual([]);
  });
});

describe('Secrets are not passed to hooks', () => {
  const env = () => ({
    PATH: process.env['PATH'],
    HOME: '/home/mishka',
    LANG: 'C',
    TZ: 'UTC',
    MISHKA_APP_ID: '1',
    MISHKA_PRIVATE_KEY: 'fake-private-key',
    MISHKA_WEBHOOK_SECRET: 'fake-webhook-secret',
    GH_TOKEN: 'ghs_REDACTED',
    UNRELATED: 'canary',
    MISHKA_HOOK_ENV_FLAGS_KEY: 'fake-flags-key',
    MISHKA_HOOK_ENV_PATH: '/nowhere',
    MISHKA_HOOK_ENV_MISHKA_PRIVATE_KEY: 'fake-private-key',
    MISHKA_HOOK_ENV_: 'nameless',
  });

  it('gives a hook only the listed variables', async () => {
    const { open, lines } = await workspaces(tarball({}), {}, env());
    const out = join(scratch, 'env');

    const workspace = open();
    await workspace.runHook({ run: `env > ${out}; ${PASS}`, label: 'Env' }, INPUT);
    await workspace.close();

    const given = Object.fromEntries(
      (await readFile(out, 'utf8'))
        .split('\n')
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    );
    // What the shell, and on macOS the system, add by themselves.
    for (const own of ['PWD', 'SHLVL', '_', 'OLDPWD', '__CF_USER_TEXT_ENCODING']) delete given[own];
    expect(Object.keys(given).sort()).toEqual(
      ['FLAGS_KEY', 'HOME', 'LANG', 'MISHKA_HOOK_INPUT', 'PATH', 'TZ'].sort(),
    );
    expect(given['PATH']).toBe(process.env['PATH']);
    expect(lines.filter((line) => line.includes('is ignored'))).toHaveLength(3);
    expect(lines.join('\n')).not.toContain('fake-');
  });

  it('takes the values it was given, and anything like a credential, out of the answer', async () => {
    const workspace = (await workspaces(tarball({}), {}, env())).open();
    const said = JSON.stringify({
      status: 'pass',
      summary: 'key fake-flags-key',
      details: '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----',
      links: ['https://example.com/?k=fake-flags-key', 'https://example.com/ok'],
    });

    const outcome = await workspace.runHook(
      { run: `printf '%s' '${said}'; echo ghs_abcdef123 fake-webhook-secret >&2`, label: 'Say' },
      INPUT,
    );
    await workspace.close();

    expect(outcome).toMatchObject({
      summary: 'key [REDACTED]',
      details: '[REDACTED]',
      stderr: '[REDACTED] [REDACTED]\n',
      links: ['https://example.com/ok'],
    });
  });
});

describe('Hooks turned off', () => {
  it.each([
    ['"off"', 'off'],
    ['unset', undefined],
    ['empty', ''],
  ])('when %s, answers each hook with a manual item and downloads nothing', async (_, value) => {
    const { open, sent } = await workspaces(tarball({}), {}, { MISHKA_APP_HOOKS: value });

    const workspace = open();
    const outcome = await workspace.runHook({ run: 'exit 1', label: 'Flags' }, INPUT);
    await workspace.close();

    expect(outcome).toEqual({
      status: 'manual',
      summary: 'Run "Flags" locally: the App does not run hooks here',
      label: 'Flags',
      durationMs: 0,
    });
    expect(sent).toEqual([]);
  });

  it('refuses a setting that is neither "on" nor "off"', () => {
    const { logger } = captureLogger();
    expect(() => createHookWorkspaces({ env: { MISHKA_APP_HOOKS: 'false' }, logger })).toThrow(
      'MISHKA_APP_HOOKS',
    );
  });
});
