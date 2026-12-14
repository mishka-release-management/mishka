import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeGitHub, META, SHAS } from '../../core/test/helpers/fake-github.js';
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
  - { name: api, repo: acme/api, source: develop, target: main, deploy: { workflow: deploy.yml } }
deploy_order: [api]
`;

let cwd: string;
let github: ReturnType<typeof fakeGitHub>;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-sync-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  github = fakeGitHub();
  await mishka(['open', '1.4.0']);
  github.writes.length = 0;
  const createdAt = new Date(Date.now() + 60_000).toISOString();
  github.runs.push({ repo: 'api', id: 7, sha: SHAS['api']!, environment: 'uat', createdAt });
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** `mishka <argv>` in the meta repo's directory, against a GitHub that remembers. */
async function mishka(argv: string[]) {
  let stdout = '';
  let stderr = '';
  publish(cwd, github);
  const context = createContext({
    cwd,
    prompter: undefined,
    env: {},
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

describe('mishka sync', () => {
  it('records the deploy runs and prints them', async () => {
    const result = await mishka(['sync']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('✓ uat/api  aaaaaaa  run 7 success');
    expect(result.stdout).toContain(`Deploy checklist: https://github.com/${META}/issues/3`);
    expect(github.issues[2]!.body).toContain('- [x] <!-- mishka:item deploy:uat:api ');

    const again = await mishka(['sync', '--version', '1.4.0']);
    expect(again.stdout).toContain('No new deploy runs for release 1.4.0.');
  });

  it('prints the runs and warnings with --json', async () => {
    github.runs.push({
      repo: 'api',
      id: 8,
      sha: SHAS['api']!,
      environment: null,
      createdAt: new Date(Date.now() + 60_000).toISOString(),
    });

    const result = await mishka(['sync', '--json']);

    expect(result.stderr).toContain('Warning: api: run 8 has no deployment environment');
    expect(JSON.parse(result.stdout)).toMatchObject({
      version: '1.4.0',
      runs: [{ repo: 'api', environment: 'uat', runId: 7, mismatch: false }],
      warnings: [expect.stringContaining('run 8')],
    });
  });

  it('writes nothing for a user who is not a release owner', async () => {
    await writeFile(join(cwd, 'mishka.yml'), CONFIG.replace('@octocat', '@someone-else'));

    const result = await mishka(['sync']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not in release.owners');
    expect(github.writes).toEqual([]);
  });

  it('says to run it again after a GitHub error', async () => {
    github.failures.when = () => true;

    const result = await mishka(['sync']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Run "mishka sync" again to finish.');
  });
});
