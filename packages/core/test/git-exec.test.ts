import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitExec, GitNotFoundError, resolveGit } from '../src/index.js';

type Call = { file: string; args: string[]; cwd: unknown; env: NodeJS.ProcessEnv };

/** An execFile that records the call and finishes with the given output. */
function recorder(calls: Call[]) {
  return ((
    file: string,
    args: string[],
    options: Record<string, unknown>,
    done: (error: Error | null, stdout: string) => void,
  ) => {
    calls.push({
      file,
      args,
      cwd: options.cwd,
      env: options.env as NodeJS.ProcessEnv,
    });
    queueMicrotask(() => done(null, 'ok'));
    return { stdin: { on() {}, end() {} } };
  }) as never;
}

describe('Executables come from PATH only', () => {
  it('Planted git.exe: the git from PATH runs and the planted file never does (Windows)', async () => {
    const checkout = 'C:\\work\\meta';
    const real = 'C:\\Program Files\\Git\\cmd\\git.exe';
    const present = new Set([`${checkout}\\git.exe`, `${checkout}\\bin\\git.exe`, real]);
    const calls: Call[] = [];
    const out = await gitExec(checkout, ['status'], {
      platform: 'win32',
      // Empty and relative entries and a folder of the checkout come first.
      pathEnv: `;.;bin;${checkout};${checkout}\\bin;C:\\Program Files\\Git\\cmd`,
      isFile: (file) => present.has(file),
      env: { PATH: '' },
      execFile: recorder(calls),
    });
    expect(out).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.file).toBe(real);
    expect(calls[0]!.args).toEqual(['-C', checkout, 'status']);
    expect(calls[0]!.cwd).toBe(os.tmpdir());
    expect(calls[0]!.cwd).not.toBe(checkout);
    expect(calls[0]!.env.NoDefaultCurrentDirectoryInExePath).toBe('1');
  });

  it('Planted git.exe: the same on a POSIX platform with a planted git', async () => {
    const checkout = '/work/meta';
    const present = new Set([`${checkout}/git`, '/usr/bin/git']);
    const calls: Call[] = [];
    await gitExec(checkout, ['status'], {
      platform: 'linux',
      pathEnv: `::.:${checkout}:/usr/bin`,
      isFile: (file) => present.has(file),
      env: { PATH: '' },
      execFile: recorder(calls),
    });
    expect(calls[0]!.file).toBe('/usr/bin/git');
    expect(calls[0]!.cwd).toBe(os.tmpdir());
    expect(calls[0]!.env.NoDefaultCurrentDirectoryInExePath).toBeUndefined();
  });

  it('Planted git.exe: a real planted file in a real checkout is not run', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'mishka-planted-'));
    const checkout = path.join(root, 'checkout');
    mkdirSync(checkout);
    for (const name of ['git', 'git.exe']) writeFileSync(path.join(checkout, name), 'planted');
    const found = resolveGit({
      pathEnv: [checkout, '.', process.env.PATH ?? ''].join(path.delimiter),
      directory: checkout,
    });
    expect(path.dirname(found).startsWith(checkout)).toBe(false);
    expect(path.isAbsolute(found)).toBe(true);
  });

  it('resolves a relative directory against this process, not the temporary folder', async () => {
    const calls: Call[] = [];
    await gitExec('some/dir', ['status'], {
      platform: 'linux',
      pathEnv: '/usr/bin',
      isFile: () => true,
      env: { PATH: '' },
      execFile: recorder(calls),
    });
    expect(calls[0]!.args[1]).toBe(path.resolve('some/dir'));
  });

  it('fails with a clear error when git is not on PATH', async () => {
    await expect(
      gitExec('/work', ['status'], {
        platform: 'linux',
        pathEnv: '.:/nowhere',
        isFile: () => false,
      }),
    ).rejects.toBeInstanceOf(GitNotFoundError);
  });

  it('runs the real git on a repository', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mishka-git-'));
    execFileSync('git', ['init', '-q', dir]);
    expect((await gitExec(dir, ['rev-parse', '--show-prefix'])).trim()).toBe('');
    await expect(gitExec(dir, ['rev-parse', 'nope'])).rejects.toMatchObject({ code: 128 });
  });

  it('keeps every git call behind gitExec', () => {
    const direct = /\b(?:execFile|execFileSync|spawn|spawnSync|execa)\(\s*['"`]git['"`]/;
    const root = path.resolve(__dirname, '../..');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = path.join(dir, name);
        if (name === 'node_modules' || name === 'dist') continue;
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.ts$/.test(name) && !file.endsWith(path.join('core', 'src', 'git-exec.ts'))) {
          if (direct.test(readFileSync(file, 'utf8'))) offenders.push(path.relative(root, file));
        }
      }
    };
    for (const pkg of readdirSync(root)) {
      if (existsSync(path.join(root, pkg, 'src'))) walk(path.join(root, pkg, 'src'));
    }
    expect(offenders).toEqual([]);
  });
});
