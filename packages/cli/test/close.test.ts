import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, parseEventComment, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeGitHub, META, SHAS } from '../../core/test/helpers/fake-github.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import { publish } from './checkout.js';

const CONFIG = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: prod
    gates:
      - type: signoff
        approvers: ['@blaise']
      - type: command
        id: cr-approved
        run: node hook.mjs
        label: CR approved
repos:
  - { name: api, repo: acme/api, source: develop, target: main, deploy: { workflow: deploy.yml } }
  - { name: worker, repo: acme/worker, source: develop, target: main, deploy: { workflow: deploy.yml } }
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
  cwd = await mkdtemp(join(tmpdir(), 'mishka-close-'));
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
const deploy = () => {
  for (const [index, repo] of ['api', 'worker'].entries()) {
    const createdAt = new Date(Date.now() + 1000).toISOString();
    github.runs.push({ repo, id: index + 1, sha: SHAS[repo]!, environment: 'prod', createdAt });
  }
};
const events = (type: string) =>
  github.issues[0]!.comments.map((comment) =>
    parseEventComment({ body: comment.body, url: '' })!,
  ).filter((event) => event.type === type);
const notOwner = () =>
  writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('@octocat', '@someone-else'));
const closedIssues = () => github.issues.map(({ closed }) => closed);
const OPEN = [undefined, undefined, undefined, undefined];

describe('mishka close', () => {
  it('Close a completed release', async () => {
    tick();
    deploy();
    await go();

    const result = await mishka(['close']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('Release 1.4.0 is closed:');
    expect(result.stdout).toContain(`Tagged api ${SHAS['api']!.slice(0, 7)} as rel/1.4.0`);
    expect(events('release.closed')).toHaveLength(1);
    expect(closedIssues()).toEqual(['completed', 'completed', 'completed', 'completed']);
  });

  it('prints the result as JSON with --json', async () => {
    tick();
    deploy();
    await go();

    const result = await mishka(['close', '--version', '1.4.0', '--json']);

    expect(JSON.parse(result.stdout)).toMatchObject({
      version: '1.4.0',
      tags: [{ repo: 'api' }, { repo: 'worker' }],
    });
  });

  it('Close with an open gate', async () => {
    deploy();
    await go();

    const result = await mishka(['close']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('✗ signoff  signoff  owners: @blaise');
    expect(github.tags).toEqual({});
    expect(closedIssues()).toEqual(OPEN);
  });

  it('Close with a deploy mismatch', async () => {
    tick();
    deploy();
    await go();
    github.runs[1]!.sha = 'e'.repeat(40);

    const result = await mishka(['close']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      `✗ worker  deployed ${'e'.repeat(40)}  manifest ${SHAS['worker']}`,
    );
    expect(github.tags).toEqual({});
    expect(closedIssues()).toEqual(OPEN);
  });

  it('writes nothing for a user who is not a release owner', async () => {
    await notOwner();

    const result = await mishka(['close']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });

  it('says to run it again after a GitHub error', async () => {
    tick();
    deploy();
    await go();
    github.failures.when = (_, path) => path.endsWith('/git/refs');

    const result = await mishka(['close']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Failed at tag: ');
    expect(result.stderr).toContain('Run "mishka close" again to finish.');
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
    'stops a running gate hook on %s and exits 130',
    async (signal) => {
      tick();
      deploy();
      const signals = new EventEmitter();
      const running = mishka(['close'], signals);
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
      expect(github.tags).toEqual({});
      expect(closedIssues()).toEqual(OPEN);
      expect(signals.listenerCount(signal)).toBe(0);
    },
    20_000,
  );
});

describe('mishka cancel', () => {
  const REASON = 'Blocking bug in payments';

  it('Cancel', async () => {
    const result = await mishka(['cancel', '--reason', REASON]);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain(`Reason: ${REASON}`);
    expect(github.tags).toEqual({});
    expect(events('release.cancelled')).toMatchObject([{ actor: 'octocat', reason: REASON }]);
    expect(closedIssues()).toEqual(['not_planned', 'not_planned', 'not_planned', 'not_planned']);
  });

  it('prints the result as JSON with --json', async () => {
    const result = await mishka(['cancel', '--reason', REASON, '--json']);

    expect(JSON.parse(result.stdout)).toMatchObject({ version: '1.4.0', reason: REASON });
  });

  it.each([[[]], [['--reason', '   ']]])('refuses a missing --reason %o', async (args) => {
    const result = await mishka(['cancel', ...args]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--reason');
    expect(github.writes).toEqual([]);
  });

  it('writes nothing for a user who is not a release owner', async () => {
    await notOwner();

    const result = await mishka(['cancel', '--reason', REASON]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });
});
