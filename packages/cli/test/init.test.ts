import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConfigError,
  createGitHubClient,
  GitHubAuthError,
  parseCentralConfig,
  selfManagedTokenAuth,
  type Logger,
} from '@mishka-release/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Fixture } from '../../core/test/helpers/fake-fetch.js';
import { recordingFetch } from '../../core/test/helpers/record-bodies.js';
import { createContext } from '../src/context.js';
import { run } from '../src/program.js';
import type { Prompter, TextQuestion } from '../src/prompts.js';
import { exitCodeFor } from '../src/run-command.js';

const TWO_REPOS = ['--repo', 'api=acme/api', '--repo', 'web=acme/web'];

let cwd: string;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'mishka-init-'));
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

const read = () => readFile(join(cwd, 'mishka.yml'), 'utf8');
const exists = () =>
  read().then(
    () => true,
    () => false,
  );

function git(...args: string[]) {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

/** Answers questions in order, applying defaults and validation as the terminal would. */
function answering(...answers: (string | boolean)[]) {
  const asked: (TextQuestion | { message: string })[] = [];
  const next = () => {
    const answer = answers.shift();
    if (answer === undefined) throw new Error(`unexpected: ${asked.at(-1)?.message}`);
    return answer;
  };
  const prompter: Prompter = {
    async text(question) {
      asked.push(question);
      const typed = next() as string;
      if (!typed && question.defaultValue !== undefined) return question.defaultValue;
      expect(question.validate?.(typed)).toBeUndefined();
      return typed;
    },
    async confirm(message) {
      asked.push({ message });
      return next() as boolean;
    },
  };
  return { prompter, asked, left: answers };
}

interface Setup {
  prompter?: Prompter;
  /** Responses GitHub gives, in order. Without this there is no token. */
  github?: (string | Fixture)[];
}

/** Runs `mishka init` in the temporary directory, with no network and no real token. */
async function mishkaInit(args: string[], { prompter, github }: Setup = {}) {
  let stdout = '';
  let stderr = '';
  const fake = recordingFetch(...(github ?? []));
  const auth = github
    ? { token: async () => 'ghs_REDACTED' }
    : selfManagedTokenAuth({ env: {}, runGh: async () => '' });
  const context = createContext({
    cwd,
    prompter,
    env: { MISHKA_DEBUG: '1' },
    output: {
      ok: (line) => (stdout += `${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) => createGitHubClient({ auth, logger, fetch: fake.fetch }),
  });
  const code = await run(['init', ...args], context);
  return { code, stdout, stderr, sent: fake.sent(), bodies: fake.bodies };
}

describe('mishka init', () => {
  it('Scaffold a meta repo', async () => {
    const { prompter, left } = answering('acme/api', '', 'acme/web', '', '', '', '');

    const result = await mishkaInit([], { prompter, github: ['rest-user'] });

    expect(result.code).toBe(0);
    expect(left).toEqual([]);
    const config = parseCentralConfig(await read());
    expect(config.version).toBe(1);
    expect(config.environments.map(({ name }) => name)).toEqual(['uat', 'prod']);
    expect(config.environments[0]?.gates?.[0]).toMatchObject({ approvers: ['@octocat'] });
    expect(config.repos).toEqual([
      { name: 'api', repo: 'acme/api', source: 'develop', target: 'main' },
      { name: 'web', repo: 'acme/web', source: 'develop', target: 'main' },
    ]);
  });

  it('Owners from init', async () => {
    const { prompter } = answering('acme/api', '', '', '', '', '');

    const result = await mishkaInit([], { prompter, github: ['rest-user'] });

    expect(result.code).toBe(0);
    expect(parseCentralConfig(await read()).release.owners).toEqual(['@octocat']);
  });

  it('asks for another short name when two repos share one', async () => {
    const { prompter, asked } = answering('acme/api', '', 'other/api', 'other-api', '', '', '');

    const result = await mishkaInit([], { prompter });

    expect(result.code).toBe(0);
    expect(asked[3]).not.toHaveProperty('defaultValue');
    expect(parseCentralConfig(await read()).deploy_order).toEqual(['api', 'other-api']);
  });

  it('Bad name at the init prompt', async () => {
    const rejected: (string | undefined)[] = [];
    const answers = ['acme/api', 'my api', 'api', '', '', '', ''];
    const asked: string[] = [];
    const prompter: Prompter = {
      async text(question) {
        asked.push(question.message);
        // Like the terminal: an answer that fails validation is asked for again.
        for (;;) {
          const typed = answers.shift();
          if (typed === undefined) throw new Error(`unexpected: ${question.message}`);
          if (!typed && question.defaultValue !== undefined) return question.defaultValue;
          const problem = question.validate?.(typed);
          if (!problem) return typed;
          rejected.push(problem);
        }
      },
      async confirm() {
        return false;
      },
    };

    const result = await mishkaInit([], { prompter, github: ['rest-user'] });

    expect(result.code).toBe(0);
    expect(rejected).toEqual(['Invalid name "my api": use only letters, digits, ".", "_" and "-"']);
    expect(parseCentralConfig(await read()).repos[0]?.name).toBe('api');
  });

  it('Bad name from --repo in non-interactive init', async () => {
    const result = await mishkaInit(['--repo', 'my api=acme/api']);

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain(
      'Invalid name "my api": use only letters, digits, ".", "_" and "-"',
    );
    expect(await exists()).toBe(false);
  });

  it('Non-interactive init', async () => {
    const result = await mishkaInit(TWO_REPOS);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Replace @your-handle');
    expect(parseCentralConfig(await read()).release.owners).toEqual(['@your-handle']);
    expect(parseCentralConfig(await read()).repos).toHaveLength(2);
  });

  it('takes the branches from --source and --target', async () => {
    await mishkaInit([...TWO_REPOS, '--source', 'next', '--target', 'trunk']);

    expect(parseCentralConfig(await read()).repos[0]).toMatchObject({
      source: 'next',
      target: 'trunk',
    });
  });

  it('Existing config is not overwritten', async () => {
    const original = Buffer.from('# mine\r\nversion: 1\n');
    await writeFile(join(cwd, 'mishka.yml'), original);
    // Answers none, so asking anything would fail the run differently.
    const { prompter, asked } = answering();

    const result = await mishkaInit([], { prompter, github: [] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--force');
    expect(asked).toEqual([]);
    expect(result.sent).toEqual([]);
    expect(await readFile(join(cwd, 'mishka.yml'))).toEqual(original);
  });

  it('overwrites with --force', async () => {
    await writeFile(join(cwd, 'mishka.yml'), 'old\n');

    const result = await mishkaInit([...TWO_REPOS, '--force']);

    expect(result.code).toBe(0);
    expect(parseCentralConfig(await read()).repos).toHaveLength(2);
  });

  it.each([
    ['no --repo', [], /Missing --repo/],
    ['a --repo without a name', ['--repo', 'acme/api'], /Invalid --repo "acme\/api"/],
    ['a repo that is not owner/name', ['--repo', 'api=api'], /owner\/name/],
    ['a flag that needs --create-repo', [...TWO_REPOS, '--org', 'acme'], /--org only applies/],
    ['an unknown flag', [...TWO_REPOS, '--nope'], /unknown option/],
  ])('exits 1 and writes nothing for %s', async (_case, args, message) => {
    const result = await mishkaInit(args);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(message);
    expect(await exists()).toBe(false);
  });

  it('Recommends the meta repo naming convention', async () => {
    // Source and target branch, "single release train?", product, then the name as suggested.
    const { prompter, asked } = answering('', '', false, 'payments', '');

    const result = await mishkaInit([...TWO_REPOS, '--create-repo', '--org', 'acme'], {
      prompter,
      github: [
        'rest-user',
        'repo-not-found',
        'repo-created',
        'repo-topics-none',
        'repo-topics-tagged',
      ],
    });

    expect(result.code).toBe(0);
    expect(asked.at(-1)).toMatchObject({
      message: 'Repository name',
      defaultValue: 'payments-releases',
    });
    expect(result.bodies[2]).toEqual({ name: 'payments-releases', private: true });
  });

  it('Tags the meta repo', async () => {
    git('init');
    git('remote', 'add', 'origin', 'git@github.com:acme/payments-releases.git');

    const result = await mishkaInit(TWO_REPOS, {
      github: ['rest-user', 'repo-topics-none', 'repo-topics-tagged'],
    });

    expect(result.code).toBe(0);
    expect(result.sent.at(-1)).toBe('PUT /repos/acme/payments-releases/topics');
    expect(result.bodies.at(-1)).toEqual({ names: ['mishka-releases'] });
    expect(result.stderr).toContain('github calls: rest=3 graphql=0');
  });

  it('Existing topics are kept', async () => {
    git('init');
    git('remote', 'add', 'origin', 'https://github.com/acme/payments-releases.git');

    const result = await mishkaInit(TWO_REPOS, {
      github: ['rest-user', 'repo-topics-platform', 'repo-topics-tagged'],
    });

    expect(result.code).toBe(0);
    expect(result.bodies.at(-1)).toEqual({ names: ['platform', 'mishka-releases'] });
  });

  it('Not a GitHub repository', async () => {
    const result = await mishkaInit(TWO_REPOS, { github: ['rest-user'] });

    expect(result.code).toBe(0);
    expect(await exists()).toBe(true);
    expect(result.sent).toEqual(['GET /user']);
    expect(result.stdout).toContain('gh repo edit <owner/name> --add-topic mishka-releases');
  });

  it('does not tag the repository around a subdirectory', async () => {
    git('init');
    git('remote', 'add', 'origin', 'git@github.com:acme/api.git');
    await mkdir(join(cwd, 'sub'));
    cwd = join(cwd, 'sub');

    const result = await mishkaInit(TWO_REPOS, { github: ['rest-user'] });
    cwd = join(cwd, '..');

    expect(result.sent).toEqual(['GET /user']);
    expect(result.stdout).toContain('No topic added');
  });

  it('Tags the meta repo: no token skips tagging with a note', async () => {
    git('init');
    git('remote', 'add', 'origin', 'git@github.com:acme/api.git');

    const result = await mishkaInit(TWO_REPOS);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain(
      'To add it later, run: gh repo edit acme/api --add-topic mishka-releases',
    );
    expect(await exists()).toBe(true);
  });

  it('keeps the file and exits 2 when the topic cannot be added', async () => {
    git('init');
    git('remote', 'add', 'origin', 'git@github.com:acme/api.git');

    const result = await mishkaInit(TWO_REPOS, { github: ['rest-user', 'repo-forbidden'] });

    expect(result.code).toBe(2);
    expect(await exists()).toBe(true);
    expect(result.stderr).toContain('mishka.yml was written, but adding the topic to acme/api');
    expect(result.stderr).toContain('gh repo edit acme/api --add-topic mishka-releases');
  });
});

describe('mishka init --create-repo', () => {
  const CREATE = [...TWO_REPOS, '--create-repo', '--org', 'acme', '--product', 'payments'];

  it('creates the meta repo, tags it and writes the file without a terminal', async () => {
    const result = await mishkaInit(CREATE, {
      github: [
        'rest-user',
        'repo-not-found',
        'repo-created',
        'repo-topics-none',
        'repo-topics-tagged',
      ],
    });

    expect(result.code).toBe(0);
    expect(result.sent).toEqual([
      'GET /user',
      'GET /repos/acme/payments-releases',
      'POST /orgs/acme/repos',
      'GET /repos/acme/payments-releases/topics',
      'PUT /repos/acme/payments-releases/topics',
    ]);
    expect(await exists()).toBe(true);
  });

  it('Rerun with --create-repo reuses the meta repo', async () => {
    // Accepts the suggested name only, so a confirmation would fail the run.
    const { prompter, asked } = answering('');

    for (const setup of [{}, { prompter }]) {
      const result = await mishkaInit(
        [...CREATE, '--source', 'develop', '--target', 'main', '--force'],
        {
          ...setup,
          github: ['rest-user', 'repo-existing', 'repo-topics-tagged', 'repo-topics-tagged'],
        },
      );

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('acme/payments-releases already exists; using it');
      expect(result.sent.every((request) => request.startsWith('GET '))).toBe(true);
    }
    expect(asked.map(({ message }) => message)).toEqual(['Repository name']);
    expect(await exists()).toBe(true);
  });

  it('Existing repository is not adopted without confirmation', async () => {
    const github = ['rest-user', 'repo-existing', 'repo-topics-platform'];
    // Source branch, target branch, repository name, then "no".
    const { prompter, asked } = answering('', '', '', false);

    const silent = await mishkaInit(CREATE, { github });
    const declined = await mishkaInit(CREATE, { prompter, github });

    expect(silent.stderr).toContain(
      'acme/payments-releases already exists and is not a meta repo; choose another --name',
    );
    expect(asked.at(-1)).toEqual({
      message: 'acme/payments-releases already exists. Use it as the meta repo?',
    });
    for (const result of [silent, declined]) {
      expect(result.code).toBe(1);
      expect(result.sent.every((request) => request.startsWith('GET '))).toBe(true);
    }
    expect(await exists()).toBe(false);
  });

  it('adopts an existing repository once confirmed, keeping its topics', async () => {
    const { prompter } = answering('', '', '', true);

    const result = await mishkaInit(CREATE, {
      prompter,
      github: [
        'rest-user',
        'repo-existing',
        'repo-topics-platform',
        'repo-topics-platform',
        'repo-topics-tagged',
      ],
    });

    expect(result.code).toBe(0);
    expect(result.bodies.at(-1)).toEqual({ names: ['platform', 'mishka-releases'] });
    expect(await exists()).toBe(true);
  });

  it('writes no file when the repository cannot be created', async () => {
    const result = await mishkaInit(CREATE, {
      github: ['rest-user', 'repo-not-found', 'repo-forbidden'],
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('"acme" organization');
    expect(await exists()).toBe(false);
  });

  it('suggests mishka-releases for a single release train', async () => {
    const { prompter, asked } = answering('', '', 'acme', true, '');

    const result = await mishkaInit([...TWO_REPOS, '--create-repo'], {
      prompter,
      github: [
        'rest-user',
        'repo-not-found',
        'repo-created',
        'repo-topics-none',
        'repo-topics-tagged',
      ],
    });

    expect(result.code).toBe(0);
    expect(asked.at(-1)).toMatchObject({ defaultValue: 'mishka-releases' });
    expect(result.bodies[2]).toEqual({ name: 'mishka-releases', private: true });
  });

  it.each([
    ['--org', ['--create-repo']],
    ['--name', ['--create-repo', '--org', 'acme']],
  ])('names the missing %s when there is no terminal', async (flag, args) => {
    const result = await mishkaInit([...TWO_REPOS, ...args], { github: [] });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Missing ${flag}`);
    expect(await exists()).toBe(false);
  });
});

describe('exit codes', () => {
  it('Auth error exit code', async () => {
    const { prompter, asked } = answering();

    for (const setup of [{}, { prompter }]) {
      const result = await mishkaInit(['--create-repo'], setup);

      expect(result.code).toBe(2);
      expect(result.stderr).toContain('Set GH_TOKEN or run "gh auth login"');
    }
    expect(asked).toEqual([]);
    expect(await exists()).toBe(false);
  });

  it('exits 1 for a ConfigError and 2 for a GitHub auth error', () => {
    expect(exitCodeFor(new ConfigError('mishka.yml', []))).toBe(1);
    expect(exitCodeFor(new GitHubAuthError('no token'))).toBe(2);
    expect(exitCodeFor('anything else')).toBe(1);
  });
});
