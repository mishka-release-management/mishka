import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HookInputV1, sampleHookInput, type GitRunner } from '../../src/index.js';

const CONFIG = fileURLToPath(new URL('../fixtures/config/validate/mishka.yml', import.meta.url));
const HEAD = 'def4567890abcdef1234567890abcdef12345678';
const BASE = 'abc1234567890abcdef1234567890abcdef12345';

/** Answers each git command line from `answers`, and fails any other as git would. */
const fakeGit =
  (answers: Record<string, string>): GitRunner =>
  async (args) => {
    const answer = answers[args.join(' ')];
    if (answer === undefined) throw new Error(`git ${args.join(' ')} failed`);
    return answer;
  };

const checkout = {
  'rev-parse --show-prefix': '\n',
  'remote get-url origin': 'git@github.com:acme/api.git\n',
  'rev-parse --verify HEAD': `${HEAD}\n`,
};

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-sample-'));
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('sample hook input', () => {
  it('Run with sample input: a normal checkout', async () => {
    await copyFile(CONFIG, join(cwd, 'mishka.yml'));

    const input = await sampleHookInput(
      { cwd, stage: 'precheck' },
      fakeGit({
        ...checkout,
        'rev-parse --verify HEAD~1': `${BASE}\n`,
        [`diff --name-only -z ${BASE} ${HEAD}`]: 'src/a.ts\0docs/café.md\0',
      }),
    );

    expect(HookInputV1.parse(input)).toEqual({
      contract: 1,
      release: { version: '0.0.0-test', id: 'rel/0.0.0-test', issue: 1 },
      stage: 'precheck',
      environment: 'prod',
      repo: { name: 'api', full_name: 'acme/api' },
      base: BASE,
      head: HEAD,
      manifest_rev: 1,
      changed_files: ['src/a.ts', 'docs/café.md'],
    });
  });

  it('Run with sample input: a repository with one commit', async () => {
    const input = await sampleHookInput(
      { cwd, stage: 'gate', environment: 'prod' },
      fakeGit({ ...checkout, [`diff --name-only -z ${HEAD} ${HEAD}`]: '' }),
    );

    expect(HookInputV1.parse(input)).toMatchObject({
      stage: 'gate',
      environment: 'prod',
      base: HEAD,
      head: HEAD,
      changed_files: [],
    });
  });

  it('Run with sample input: a directory outside git', async () => {
    const input = await sampleHookInput({ cwd, stage: 'precheck' }, fakeGit({}));

    expect(HookInputV1.parse(input)).toMatchObject({
      environment: 'test',
      repo: { name: basename(cwd), full_name: `local/${basename(cwd)}` },
      base: '0'.repeat(40),
      head: '1'.repeat(40),
      changed_files: [],
    });
  });
});
