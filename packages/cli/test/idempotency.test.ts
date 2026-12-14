/**
 * Every command that changes a release is run twice on the demo release, against a GitHub that
 * remembers and counts write calls. The second run makes none.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGitHubClient, type Logger } from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fakeGitHub, META } from '../../core/test/helpers/fake-github.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import { publish } from './checkout.js';

/** Release candidate tags, a command precheck and both kinds of gate, so that all are rerun. */
const CONFIG = `
version: 1
release:
  owners: ['@octocat']
  rc_tags: true
environments:
  - name: uat
    gates:
      - type: signoff
        approvers: ['@blaise']
      - type: command
        id: cr-approved
        run: node gate.mjs
        label: CR approved
  - name: prod
    gates:
      - type: signoff
        approvers: ['@blaise']
repos:
  - { name: api, repo: acme/api, source: develop, target: main, deploy: { workflow: deploy.yml } }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
prechecks:
  - { id: feature-flags, type: command, run: node precheck.mjs, label: Feature flags }
`;

const REPO_FILES = {
  api: `version: 1
hooks:
  migrations: ["migrations/**"]
prechecks: [feature-flags]
`,
};

const answer = (summary: string) =>
  `console.log(JSON.stringify({ status: 'pass', summary: '${summary}' }));\n`;

const NEW_HEAD = 'e'.repeat(40);

let cwd: string;
let github: ReturnType<typeof fakeGitHub>;
let pulls: { api: string[] };

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-idempotency-'));
  await writeFile(join(cwd, 'mishka.yml'), CONFIG);
  await writeFile(join(cwd, 'gate.mjs'), answer('CR-1 approved'));
  await writeFile(join(cwd, 'precheck.mjs'), answer('flags are off'));
  pulls = { api: ['Add retries'] };
  github = fakeGitHub({
    repoFiles: REPO_FILES,
    pulls,
    files: { api: ['migrations/001.sql'] },
  });
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

/** `mishka <argv>` in the meta repo's directory, with the write calls it made. */
async function mishka(...argv: string[]) {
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
  github.writes.length = 0;
  const code = await run(argv, context);
  return { code, stdout, stderr, writes: [...github.writes] };
}

/** Runs the command once, which must succeed and write something, then returns a second run. */
async function twice(...argv: string[]) {
  const first = await mishka(...argv);
  expect(first).toMatchObject({ code: 0, stderr: '' });
  expect(first.writes).not.toEqual([]);
  return mishka(...argv);
}

async function openRelease() {
  expect(await mishka('open', '1.4.0')).toMatchObject({ code: 0 });
}

/** Ticks the first open box of a section's item in the browser. */
const tick = (issue: number, item: string) =>
  github.edit(issue, 'blaise', (body) => {
    const line = `- [ ] <!-- mishka:item ${item} `;
    expect(body).toContain(line);
    return body.replace(line, `- [x] <!-- mishka:item ${item} `);
  });

function deploy(environment: string) {
  const createdAt = new Date(Date.now() + 60_000).toISOString();
  const id = github.runs.length + 1;
  github.runs.push({ repo: 'api', id, sha: github.heads['api']!, environment, createdAt });
}

async function promoteToProd() {
  tick(1, 'gate:uat:signoff');
  expect(await mishka('promote', 'prod')).toMatchObject({ code: 0, stderr: '' });
}

describe('idempotency', () => {
  it('Second run writes nothing: open --resume', async () => {
    github.failures.when = (method, path) => method === 'POST' && path.endsWith('/sub_issues');
    expect(await mishka('open', '1.4.0')).toMatchObject({ code: 2 });
    github.failures.when = undefined;

    const second = await twice('open', '1.4.0', '--resume');

    expect(second).toMatchObject({ code: 0, stderr: '', writes: [] });
  });

  it('Second run writes nothing: refresh', async () => {
    await openRelease();
    deploy('uat');
    expect(await mishka('sync')).toMatchObject({ code: 0 });
    // Ticks of every kind, which the revision takes away and records.
    tick(1, 'gate:uat:signoff');
    tick(4, 'testing:api:1');
    pulls.api.push('Fix timeouts');
    github.heads['api'] = NEW_HEAD;

    const second = await twice('refresh');

    expect(second).toMatchObject({ code: 0, stderr: '', writes: [] });
    expect(second.stdout).toContain('manifest rev 2; no source branch has moved.');
    expect(github.tags['api']).toMatchObject({ 'rel/1.4.0-rc.2': NEW_HEAD });
  });

  it('Second run writes nothing: sync', async () => {
    await openRelease();
    deploy('uat');

    const second = await twice('sync');

    expect(second).toMatchObject({ code: 0, stderr: '', writes: [] });
  });

  it('Second run writes nothing: promote prod', async () => {
    await openRelease();
    tick(1, 'gate:uat:signoff');

    const second = await twice('promote', 'prod');

    // It refuses: the release is there already.
    expect(second).toMatchObject({ code: 1, writes: [] });
    expect(second.stderr).toContain('is already in prod, the last environment.');
  });

  it('Second run writes nothing: close', async () => {
    await openRelease();
    await promoteToProd();
    tick(1, 'gate:prod:signoff');
    // The worker has no deploy workflow, so only an owner's tick vouches for it.
    github.edit(3, 'octocat', (body) =>
      body.replace('- [ ] <!-- mishka:item deploy:prod:worker ', (line) =>
        line.replace('[ ]', '[x]'),
      ),
    );
    deploy('prod');

    const second = await twice('close');

    // It refuses: a closed release is not an open one.
    expect(second).toMatchObject({ code: 1, writes: [] });
    expect(second.stderr).toContain('No release is open');
  });
});
