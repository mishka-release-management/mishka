import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, parseEventComment, type Logger } from '@mishka-release/core';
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
    gates:
      - type: signoff
        approvers: ['@blaise']
      - type: command
        id: cr-approved
        run: node hook.mjs
        label: CR approved
  - name: prod
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
`;

/** Answers at once when `go` exists; until then it says it has started, and waits. */
const HOOK = `
import { existsSync, writeFileSync } from 'node:fs';
if (existsSync('go')) console.log(JSON.stringify({ status: 'pass', summary: 'CR-1 approved' }));
else {
  writeFileSync('started', String(process.pid));
  setTimeout(() => {}, 30_000);
}
`;

let cwd: string;
let github: ReturnType<typeof fakeGitHub>;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-promote-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  await writeFile(join(cwd, 'hook.mjs'), HOOK);
  github = fakeGitHub();
  await mishka(['open', '1.4.0']);
  github.writes.length = 0;
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** `mishka <argv>` in the meta repo's directory, against a GitHub that remembers. */
async function mishka(argv: string[], signals: EventEmitter = new EventEmitter()) {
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
  const code = await run(argv, context);
  return { code, stdout, stderr };
}

const tick = () => github.edit(1, 'blaise', (body) => body.replace('- [ ]', '- [x]'));
const go = () => writeFile(join(cwd, 'go'), '');
const events = (type: string) =>
  github.issues[0]!.comments.map((comment) =>
    parseEventComment({ body: comment.body, url: '' })!,
  ).filter((event) => event.type === type);
const notOwner = () =>
  writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('@octocat', '@someone-else'));

describe('mishka promote', () => {
  it('Promote after gates pass', async () => {
    tick();
    await go();

    const result = await mishka(['promote', 'prod']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('Release 1.4.0 is now in prod.');
    expect(result.stdout).toContain(`Deploy checklist: https://github.com/${META}/issues/3`);
    expect(github.issues[2]!.body).toContain('mishka:item deploy:prod:api ');
    expect(events('gate.passed')).toHaveLength(2);
  });

  it('prints the gates and events with --json', async () => {
    tick();
    await go();

    const result = await mishka(['promote', 'prod', '--json']);

    expect(JSON.parse(result.stdout)).toMatchObject({
      from: 'uat',
      to: 'prod',
      gates: [{ id: 'signoff' }, { id: 'cr-approved', status: 'passed' }],
    });
  });

  it('Promote with an open gate', async () => {
    await go();

    const result = await mishka(['promote', 'prod']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('✗ signoff  signoff  owners: @blaise');
    expect(github.writes).toEqual([]);
  });

  it('Promote out of order', async () => {
    const result = await mishka(['promote', 'uat']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('the next environment is prod');
    expect(github.writes).toEqual([]);
  });

  it('writes nothing for a user who is not a release owner', async () => {
    await notOwner();

    const result = await mishka(['promote', 'prod']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });

  it('says to run it again after a GitHub error', async () => {
    tick();
    await go();
    github.failures.when = () => true;

    const result = await mishka(['promote', 'prod']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Run "mishka promote prod" again to finish.');
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
    'stops a running gate hook on %s and exits 130',
    async (signal) => {
      tick();
      const signals = new EventEmitter();
      const running = mishka(['promote', 'prod'], signals);
      const started = join(cwd, 'started');
      await vi.waitFor(() => expect(readFileSync(started, 'utf8')).not.toBe(''), {
        timeout: 10_000,
      });

      signals.emit(signal);
      const result = await running;

      expect(result.code).toBe(130);
      expect(result.stderr).toContain('Stopped.');
      const pid = Number(readFileSync(started, 'utf8'));
      expect(() => process.kill(pid, 0)).toThrow();
      expect(github.writes).toEqual([]);
      expect(signals.listenerCount(signal)).toBe(0);
    },
    20_000,
  );
});

describe('mishka waive', () => {
  const REASON = 'CAB approved offline, CHG0012345';

  it('Waive by an owner', async () => {
    const result = await mishka(['waive', 'cr-approved', '--reason', REASON]);

    expect(result).toMatchObject({ code: 0 });
    expect(result.stdout).toContain('Waived uat/cr-approved for release 1.4.0');
    expect(events('gate.waived')).toMatchObject([
      { actor: 'octocat', gate: 'cr-approved', reason: REASON },
    ]);
  });

  it('waives a gate of another environment with --env, and prints JSON', async () => {
    await writeFile(
      join(cwd, 'mishka.yml'),
      CONFIG.replace(
        '  - name: prod\n',
        '  - name: prod\n    gates:\n      - { type: signoff, approvers: [blaise] }\n',
      ),
    );

    const result = await mishka([
      'waive',
      'signoff',
      '--env',
      'prod',
      '--reason',
      REASON,
      '--json',
    ]);

    expect(JSON.parse(result.stdout)).toMatchObject({ environment: 'prod', gate: 'signoff' });
  });

  it('Waive by a non-owner', async () => {
    await notOwner();

    const result = await mishka(['waive', 'cr-approved', '--reason', 'urgent']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });

  it('Waive without a reason', async () => {
    const result = await mishka(['waive', 'cr-approved']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--reason');
    expect(github.writes).toEqual([]);
  });
});
