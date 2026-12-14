import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it, vi } from 'vitest';
import {
  AuditEventV1,
  hookChecklistLine,
  hookEvent,
  HookInputV1,
  HookResultV1,
  runHook,
  type HookInput,
} from '../../src/index.js';

const cwd = fileURLToPath(new URL('../fixtures/hooks', import.meta.url));
const published = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../../../schemas/${name}.schema.json`, import.meta.url), 'utf8'),
  );

const input: HookInput = {
  contract: 1,
  release: { version: '1.4.0', id: 'rel/1.4.0', issue: 482 },
  stage: 'precheck',
  environment: 'uat',
  repo: { name: 'api', full_name: 'acme/api' },
  base: 'abc1234567890abcdef1234567890abcdef12345',
  head: 'def4567890abcdef1234567890abcdef12345678',
  manifest_rev: 2,
  changed_files: ['db/migrations/0042_add_index.sql'],
};

const run = (command: string, timeout?: number) =>
  runHook({ run: command, label: 'flags', timeout }, input, { cwd });

/** What `sleep.ts` says about itself on stderr. */
const sleeper = (stderr = '') =>
  JSON.parse(stderr.split('\n').find((line) => line.startsWith('{"pid"')) ?? 'null') as {
    pid: number;
    inputFile: string;
  };

const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const expectGone = (pid: number) => vi.waitFor(() => expect(alive(pid)).toBe(false));

describe('command hooks', () => {
  it('Passing hook', async () => {
    const outcome = await run('node pass.ts');

    const stdin = JSON.parse(outcome.stderr ?? '');
    expect(new Ajv2020().compile(published('hook-input'))(stdin)).toBe(true);
    expect(HookInputV1.parse(stdin)).toEqual(input);

    const event = hookEvent(outcome, { repo: 'api', at: '2026-12-10T14:02:00Z', actor: 'alice' });
    expect(AuditEventV1.parse(event)).toEqual({
      v: 1,
      type: 'precheck.result',
      repo: 'api',
      check: 'flags',
      status: 'pass',
      summary: '3 flags defined',
      at: '2026-12-10T14:02:00Z',
      actor: 'alice',
    });
    expect(hookChecklistLine(outcome)).toBe('- **flags**: passed: 3 flags defined');
  });

  it(
    'Passing hook: a background process holding the output does not fail it',
    { timeout: 15_000 },
    async () => {
      const outcome = await run('node escape.ts', 10);
      const { pid } = sleeper(outcome.stderr);
      // It outlives the runner by design; the test cleans it up.
      if (alive(pid)) process.kill(pid, 'SIGKILL');

      expect(outcome).toMatchObject({ status: 'pass', summary: '3 flags defined' });
      expect(outcome.durationMs).toBeLessThan(8_000);
      await expectGone(pid);
    },
  );

  it('Invalid output', async () => {
    const outcome = await run('node invalid.ts');

    expect(outcome).toMatchObject({ status: 'fail', summary: 'invalid hook output' });
    expect(outcome.stderr).toContain('checking flags');
    expect(outcome.details).toContain('not valid JSON');
  });

  it.each([
    ['a misspelt key', { status: 'pass', sumary: 'fine' }],
    ['a blank summary', { status: 'pass', summary: ' ' }],
    ['a link that is not http', { status: 'pass', summary: 'ok', links: ['javascript:alert(1)'] }],
  ])('Invalid output: %s', async (_, result) => {
    expect(HookResultV1.safeParse(result).success).toBe(false);
    const outcome = await runHook(
      { run: 'node -e "console.log(process.env.RESULT)"', label: 'flags' },
      input,
      { env: { RESULT: JSON.stringify(result) } },
    );
    expect(outcome).toMatchObject({ status: 'fail', summary: 'invalid hook output', stderr: '' });
  });

  it('Invalid output: more than the cap is dropped and noted', async () => {
    const outcome = await run('node flood.ts');

    expect(outcome).toMatchObject({ summary: 'invalid hook output', truncated: true });
    expect(outcome.stderr).toBe(`${'x'.repeat(1024 * 1024)}\n[truncated]`);
  });

  it('Timeout', { timeout: 15_000 }, async () => {
    // Two commands, so the shell stays and the sleeper is its child: only a group kill stops it.
    const outcome = await run('node sleep.ts && node pass.ts', 5);

    expect(outcome).toMatchObject({ status: 'fail', summary: 'timed out after 5s' });
    expect(outcome.durationMs).toBeGreaterThanOrEqual(4_900);
    // Stopped before the sleeper's 10 seconds were up, with room for a loaded runner.
    expect(outcome.durationMs).toBeLessThan(9_000);
    const { pid, inputFile } = sleeper(outcome.stderr);
    await expectGone(pid);
    expect(existsSync(inputFile)).toBe(false);
  });

  it('Timeout: a hook that ignores SIGTERM is killed', { timeout: 15_000 }, async () => {
    const outcome = await run('node sleep.ts ignore-sigterm && node pass.ts', 1);

    expect(outcome.summary).toBe('timed out after 1s');
    expect(outcome.durationMs).toBeGreaterThanOrEqual(2_900);
    expect(outcome.durationMs).toBeLessThan(6_000);
    await expectGone(sleeper(outcome.stderr).pid);
  });

  it('Manual status', async () => {
    const outcome = await run('node manual.ts');

    expect(outcome.status).toBe('manual');
    expect(hookChecklistLine(outcome)).toBe('- [ ] **flags**: Confirm the change request');
  });

  it('Manual status: the line cannot break out of its list item', () => {
    const line = hookChecklistLine({
      status: 'manual',
      label: 'flags',
      summary: 'one\n<!-- mishka:end checks -->',
      durationMs: 1,
    });

    expect(line).toBe('- [ ] **flags**: one \\<\\!-- mishka:end checks --\\>');
  });

  it('Non-zero exit', async () => {
    const outcome = await run('node exit-code.ts');

    expect(outcome).toMatchObject({ status: 'fail', summary: 'exited with code 3' });
    expect(outcome.stderr).toContain('flag service unreachable');
  });

  it('Input file', async () => {
    const outcome = await run('node input-file.ts');

    const { path, file, stdin } = JSON.parse(outcome.details ?? '');
    expect(file).toBe(stdin);
    expect(JSON.parse(file)).toEqual(input);
    expect(existsSync(path)).toBe(false);
  });

  it('publishes the link protocol in the result schema', () => {
    const validate = new Ajv2020({ validateFormats: false }).compile(published('hook-result'));
    const result = { status: 'pass', summary: 'ok' };

    expect(validate({ ...result, links: ['https://example.com/flags'] })).toBe(true);
    expect(validate({ ...result, links: ['ftp://example.com/flags'] })).toBe(false);
  });

  it('records a hook that does not read its input', async () => {
    const big = { ...input, changed_files: Array<string>(50_000).fill('db/migrations/0042.sql') };
    const outcome = await runHook({ run: 'node manual.ts', label: 'flags' }, big, { cwd });

    expect(outcome.status).toBe('manual');
  });

  it('records a hook that cannot start', async () => {
    const outcome = await runHook({ run: 'node pass.ts', label: 'flags' }, input, {
      cwd: `${cwd}/missing`,
    });

    expect(outcome).toMatchObject({ status: 'fail', summary: 'could not start' });
  });

  it('Run with recorded input: the given text is sent byte for byte', async () => {
    const inputText = `${JSON.stringify(input, null, 4)}\n\n`;

    const outcome = await runHook({ run: 'node input-file.ts', label: 'flags' }, input, {
      cwd,
      inputText,
    });

    const { file, stdin } = JSON.parse(outcome.details ?? '');
    expect(stdin).toBe(inputText);
    expect(file).toBe(inputText);
  });

  it('records an aborted hook as stopped', { timeout: 15_000 }, async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);

    const outcome = await runHook({ run: 'node sleep.ts && node pass.ts', label: 'flags' }, input, {
      cwd,
      signal: controller.signal,
    });

    expect(outcome).toMatchObject({ status: 'fail', summary: 'stopped', noResult: true });
    expect(outcome.durationMs).toBeLessThan(5_000);
    await expectGone(sleeper(outcome.stderr).pid);
  });

  it('kills an aborted hook that ignores SIGTERM', { timeout: 15_000 }, async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_000);

    const outcome = await runHook(
      { run: 'node sleep.ts ignore-sigterm && node pass.ts', label: 'flags' },
      input,
      { cwd, signal: controller.signal },
    );

    expect(outcome.summary).toBe('stopped');
    expect(outcome.durationMs).toBeGreaterThanOrEqual(2_900);
    await expectGone(sleeper(outcome.stderr).pid);
  });

  it('does not start a hook that is already aborted', async () => {
    const outcome = await runHook({ run: 'node pass.ts', label: 'flags' }, input, {
      cwd,
      signal: AbortSignal.abort(),
    });

    expect(outcome).toMatchObject({ summary: 'stopped', stderr: '' });
  });

  it('refuses input that breaks the contract', async () => {
    await expect(
      runHook({ run: 'node pass.ts', label: 'flags' }, { ...input, head: 'def456' }, { cwd }),
    ).rejects.toThrow('40-character SHA');
  });
});

describe('what a hook event carries', () => {
  const context = { repo: 'api', at: '2026-12-13T10:00:00Z' };
  const outcome = { label: 'Flags', durationMs: 1, status: 'fail', summary: 'exited' } as const;

  it('fences the stderr of a run that gave no result, without its secrets', () => {
    const event = hookEvent(
      { ...outcome, noResult: true, stderr: 'see ```here```\ntoken ghp_0123456789abcdefgh\n' },
      context,
    );

    expect(event).toMatchObject({
      details: 'stderr:\n\n````\nsee ```here```\ntoken [REDACTED]\n````',
    });
  });

  it('leaves stderr out when the hook gave a result', () => {
    const event = hookEvent({ ...outcome, details: '  ', stderr: 'noise' }, context);

    expect(event).not.toHaveProperty('details');
  });
});
