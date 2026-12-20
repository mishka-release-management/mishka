import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HookInputV1 } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';

const fixtures = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const CONFIG = fixtures('./fixtures/hook-test');
/** The fixture hooks of the runner's own tests. */
const HOOKS = fixtures('../../core/test/fixtures/hooks');

const RECORDED = `{
    "contract": 1,
  "release": {"version": "1.4.0", "id": "rel/1.4.0", "issue": 482},
  "stage": "precheck",  "environment": "uat",
  "repo": {"name": "café", "full_name": "acme/café"},
  "base": "abc1234567890abcdef1234567890abcdef12345",
  "head": "def4567890abcdef1234567890abcdef12345678",
  "manifest_rev": 2,
  "changed_files": []
}
\n`;

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-hook-test-'));
  await cp(HOOKS, cwd, { recursive: true });
  await cp(CONFIG, cwd, { recursive: true });
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** Runs `mishka hook test` in the temporary directory, which is not a git repository. */
async function mishkaHookTest(args: string[], signals = new EventEmitter()) {
  let stdout = '';
  let stderr = '';
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
    signals,
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: () => Promise.reject(new Error('hook test needs no GitHub client')),
  });
  const code = await run(['hook', 'test', ...args], context);
  return { code, stdout, stderr };
}

async function json(args: string[]) {
  const result = await mishkaHookTest([...args, '--json']);
  return { ...result, report: JSON.parse(result.stdout) };
}

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

describe('mishka hook test', () => {
  it('Run with sample input', async () => {
    const result = await mishkaHookTest(['check-flags']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('"version": "0.0.0-test"');
    expect(result.stdout).toContain(
      'Result: pass — 3 flags defined (✓ matches the hook-result schema)',
    );
    expect(result.stdout).toMatch(/^Took \d+\.\ds$/m);

    const { report } = await json(['check-flags']);
    // The hook writes what it was sent to stderr.
    expect(JSON.parse(report.outcome.stderr)).toEqual(HookInputV1.parse(report.input));
    expect(report).toMatchObject({
      valid: true,
      input: {
        stage: 'precheck',
        environment: 'uat',
        repo: { name: basename(cwd), full_name: `local/${basename(cwd)}` },
      },
    });
  });

  it('Run with sample input: a command gate in several environments is one hook', async () => {
    const { code, report } = await json(['smoke', '--environment', 'prod']);

    expect(code).toBe(0);
    expect(report.input).toMatchObject({ stage: 'gate', environment: 'prod' });
  });

  it('Run with recorded input', async () => {
    await writeFile(join(cwd, 'input.json'), RECORDED);

    const { code, report } = await json(['echo-input', '--input', 'input.json']);

    expect(code).toBe(0);
    const { file, stdin } = JSON.parse(report.outcome.details);
    expect(Buffer.from(stdin)).toEqual(await readFile(join(cwd, 'input.json')));
    expect(file).toBe(stdin);
    expect(report.input).toEqual(JSON.parse(RECORDED));
  });

  it('Invalid hook output', async () => {
    const result = await mishkaHookTest(['broken-output']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('✗ invalid hook output: ');
    expect(result.stderr).toContain('does not match the hook-result schema');
    expect(result.stdout).toContain('stderr:\nchecking flags\n');

    const { code, report } = await json(['broken-output']);
    expect(code).toBe(1);
    expect(report).toMatchObject({ valid: false, outcome: { summary: 'invalid hook output' } });
  });

  it('Invalid hook output: a valid fail result exits 0', async () => {
    await writeFile(
      join(cwd, 'pass.ts'),
      `console.log(JSON.stringify({ status: 'fail', summary: 'invalid hook output' }));`,
    );

    const { code, report } = await json(['check-flags']);

    expect(code).toBe(0);
    expect(report).toMatchObject({ valid: true, outcome: { status: 'fail' } });
  });

  it('Unknown hook', async () => {
    const result = await mishkaHookTest(['no-such-hook']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toBe(
      'No hook named "no-such-hook". Hooks found:\n' +
        '  check-flags (precheck)\n' +
        '  broken-output (precheck)\n' +
        '  echo-input (precheck)\n' +
        '  slow-check (precheck)\n' +
        '  smoke (gate)\n',
    );
  });

  it('Unknown hook: a name that two hooks share is refused', async () => {
    const central = await readFile(join(cwd, 'mishka.yml'), 'utf8');
    await writeFile(
      join(cwd, 'mishka.yml'),
      `${central}  - { id: smoke, type: command, run: node pass.ts, label: Smoke precheck }\n`,
    );

    const result = await mishkaHookTest(['smoke']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('More than one hook is named "smoke"');
    expect(result.stderr).toContain('smoke (precheck)\n  smoke (gate)');
  });

  it('Hook test in a service repo', async () => {
    await rm(join(cwd, 'mishka.yml'));
    // Whatever a service repo's own file says, its command is not run.
    await writeFile(
      join(cwd, '.mishka.yml'),
      'version: 1\nprechecks: [{ type: command, run: touch ran, label: Feature flags }]\n',
    );

    const result = await mishkaHookTest(['feature-flags']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toBe(
      "Hooks are defined in the meta repo's mishka.yml; run this from the meta repo.\n",
    );
    expect(existsSync(join(cwd, 'ran'))).toBe(false);
  });

  it('Hook test in a service repo: its .mishka.yml is not read beside mishka.yml', async () => {
    await writeFile(
      join(cwd, '.mishka.yml'),
      'version: 1\nprechecks: [{ type: command, run: touch ran, label: Own check }]\n',
    );

    const result = await mishkaHookTest(['own-check']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toContain('No hook named "own-check"');
    expect(existsSync(join(cwd, 'ran'))).toBe(false);
  });

  it('Recorded input that breaks the contract', async () => {
    const input = JSON.parse(RECORDED);
    delete input.head;
    await writeFile(join(cwd, 'input.json'), JSON.stringify(input));
    await writeFile(
      join(cwd, 'pass.ts'),
      `import { writeFileSync } from 'node:fs';\nwriteFileSync('ran', '');`,
    );

    const result = await mishkaHookTest(['check-flags', '--input', 'input.json']);

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toContain('at head');
    expect(existsSync(join(cwd, 'ran'))).toBe(false);
  });

  it('refuses --environment with --input', async () => {
    const result = await mishkaHookTest(['check-flags', '--input', 'a.json', '--environment', 'x']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('cannot be used with');
  });

  it.each(['SIGINT', 'SIGTERM'])(
    'stops the hook and exits 130 on %s',
    { timeout: 15_000 },
    async (signal) => {
      await writeFile(
        join(cwd, 'sleep.ts'),
        `import { writeFileSync } from 'node:fs';\n` +
          `writeFileSync('pid', String(process.pid));\nsetTimeout(() => {}, 10_000);`,
      );
      const signals = new EventEmitter();
      const running = mishkaHookTest(['slow-check'], signals);
      const pid = await vi.waitFor(
        async () => {
          const written = Number(await readFile(join(cwd, 'pid'), 'utf8'));
          expect(written).toBeGreaterThan(0);
          return written;
        },
        { timeout: 5_000 },
      );

      signals.emit(signal);
      const result = await running;

      expect(result.code).toBe(130);
      expect(result.stderr).toContain('✗ stopped');
      await vi.waitFor(() => expect(alive(pid)).toBe(false));
      expect(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM')).toBe(0);
    },
  );
});
