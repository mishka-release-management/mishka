import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
  - name: prod
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
deploy_order: [api]
prechecks:
  - { id: flags, type: command, run: node hook.mjs, label: Flags }
`;

const REPO_FILES = {
  api: 'version: 1\nprechecks: [flags]\n',
};

/** Answers at once when `go` exists; until then it says it has started, and waits. */
const HOOK = `
import { existsSync, writeFileSync } from 'node:fs';
if (existsSync('go')) console.log(JSON.stringify({ status: 'pass', summary: 'ok' }));
else {
  writeFileSync('started', String(process.pid));
  setTimeout(() => {}, 30_000);
}
`;

const NEW_HEAD = 'e'.repeat(40);

let cwd: string;
let github: ReturnType<typeof fakeGitHub>;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-refresh-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  await writeFile(join(cwd, 'hook.mjs'), HOOK);
  await writeFile(join(cwd, 'go'), '');
  github = fakeGitHub({ repoFiles: REPO_FILES });
  await mishka(['open', '1.4.0']);
  github.heads['api'] = NEW_HEAD;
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

describe('mishka refresh', () => {
  it('records the moved repo and prints what it checked', async () => {
    const result = await mishka(['refresh']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('Release 1.4.0 is now at manifest rev 2; moved: api.');
    expect(result.stdout).toContain('Checked again: api');
  });

  it('prints the result as JSON with --json', async () => {
    const result = await mishka(['refresh', '--version', '1.4.0', '--json']);

    expect(JSON.parse(result.stdout)).toMatchObject({
      version: '1.4.0',
      rev: 2,
      moved: ['api'],
      refreshed: ['api'],
    });
  });

  it('writes nothing for a user who is not a release owner', async () => {
    await writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('@octocat', '@someone-else'));

    const result = await mishka(['refresh']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });

  it('exits 2 and prints a manifest.revised that could not be posted', async () => {
    github.failures.when = (method, path) => method === 'POST' && path.endsWith('/comments');

    const result = await mishka(['refresh']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('These audit events were not recorded:\n{"v":1,');
    expect(result.stderr).toContain('"type":"manifest.revised","rev":2');
    expect(result.stderr).toContain('Run "mishka refresh" again to finish.');
  });

  it.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
    'stops a running hook on %s, exits 130, and finishes when run again',
    async (signal) => {
      await rm(join(cwd, 'go'));
      const signals = new EventEmitter();
      const running = mishka(['refresh'], signals);
      const started = join(cwd, 'started');
      await vi.waitFor(() => expect(readFileSync(started, 'utf8')).not.toBe(''), {
        timeout: 10_000,
      });

      signals.emit(signal);
      const result = await running;

      expect(result.code).toBe(130);
      expect(result.stderr).toContain('Stopped. Run "mishka refresh" again to finish.');
      const pid = Number(readFileSync(started, 'utf8'));
      expect(() => process.kill(pid, 0)).toThrow();

      await writeFile(join(cwd, 'go'), '');
      const again = await mishka(['refresh']);
      expect(again.stdout).toContain('no source branch has moved.\nChecked again: api');
    },
  );
});
