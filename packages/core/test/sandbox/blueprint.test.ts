import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { parseCentralConfig, parseRepoConfig } from '../../src/index.js';
import { CHECKOUT } from '../../src/sandbox/files/workflows.js';
import {
  branchBase,
  resolveHistory,
  sandboxBlueprint,
  seedCommit,
  seededTrees,
} from '../../src/sandbox/blueprint.js';

const blueprint = () => sandboxBlueprint({ org: 'acme-sandbox', owner: 'octocat' });
const services = () => blueprint().repos.filter(({ name }) => name !== 'demo-meta');
const finalFiles = (name: string) => {
  const repo = blueprint().repos.find((candidate) => candidate.name === name)!;
  return resolveHistory(repo).at(-1)!.files;
};

describe('the sandbox blueprint', () => {
  it('writes a mishka.yml that passes validation', () => {
    const text = finalFiles('demo-meta')['mishka.yml']!;

    const config = parseCentralConfig(text);

    expect(config.release.owners).toEqual(['@octocat']);
    expect(config.environments.map(({ name }) => name)).toEqual(['uat', 'prod']);
    for (const environment of config.environments) {
      expect(environment.gates).toEqual([{ type: 'signoff', approvers: ['@octocat'] }]);
    }
    expect(config.repos).toEqual(
      ['api', 'web', 'worker'].map((name) => ({
        name,
        repo: `acme-sandbox/demo-${name}`,
        source: 'develop',
        target: 'main',
        deploy: { workflow: 'deploy.yml', inputs: { environment: '{environment}' } },
      })),
    );
    expect(config.deploy_order).toEqual(['api', ['web', 'worker']]);
  });

  it('writes a .mishka.yml for each service that passes validation', () => {
    expect(parseRepoConfig(finalFiles('demo-api')['.mishka.yml']!).hooks).toEqual({
      migrations: ['db/migrations/**'],
    });
    expect(parseRepoConfig(finalFiles('demo-web')['.mishka.yml']!).hooks).toEqual({
      env_schema: '.env.example',
    });
    expect(parseRepoConfig(finalFiles('demo-worker')['.mishka.yml']!)).toEqual({ version: 1 });
  });

  it('gives each service its own history and stack', () => {
    const ahead = Object.fromEntries(
      services().map((repo) => [repo.name, repo.branches['develop']! - repo.branches['main']!]),
    );

    expect(ahead).toEqual({ 'demo-api': 3, 'demo-web': 2, 'demo-worker': 4 });
    expect(finalFiles('demo-api')).toHaveProperty('package.json');
    expect(finalFiles('demo-web')).toHaveProperty('check.sh');
    expect(finalFiles('demo-worker')).toHaveProperty(['worker/retry.py']);
  });

  describe('Demo deploy workflow', () => {
    const workflows = services().map((repo) => [
      repo.name,
      finalFiles(repo.name)['.github/workflows/deploy.yml']!,
    ]);

    it.each(workflows)('%s asks for an environment and can be told to fail', (_name, text) => {
      const workflow = parse(text!) as {
        on: {
          workflow_dispatch: { inputs: Record<string, { required?: boolean; default?: string }> };
        };
        jobs: {
          deploy: { environment: string; steps: { run: string; env: Record<string, string> }[] };
        };
      };

      const { inputs } = workflow.on.workflow_dispatch;
      expect(inputs['environment']).toMatchObject({ required: true });
      expect(inputs['fail']).toMatchObject({ default: 'false' });
      expect(workflow.jobs.deploy.environment).toBe('${{ inputs.environment }}');
      const [{ run, env }] = workflow.jobs.deploy.steps as [
        { run: string; env: Record<string, string> },
      ];
      expect(env).toEqual({
        DEPLOY_ENVIRONMENT: '${{ inputs.environment }}',
        DEPLOY_FAIL: '${{ inputs.fail }}',
      });

      // The script as the runner runs it, with the inputs filled in.
      const deploy = (fail: string) =>
        spawnSync('sh', ['-c', run], {
          encoding: 'utf8',
          env: {
            GITHUB_SHA: 'abc123',
            DEPLOY_ENVIRONMENT: 'uat',
            DEPLOY_FAIL: fail,
            PATH: process.env['PATH']!,
          },
        });
      const passing = deploy('false');
      expect(passing.status).toBe(0);
      expect(passing.stdout).toContain('abc123');
      expect(passing.stdout).toContain('uat');
      expect(deploy('true').status).toBe(1);
    });

    it('uses only checkout, pinned to a commit', () => {
      for (const repo of services()) {
        for (const path of ['.github/workflows/ci.yml', '.github/workflows/deploy.yml']) {
          const uses = [...finalFiles(repo.name)[path]!.matchAll(/uses: (.*)/g)].map(
            ([, action]) => action,
          );
          expect(uses.every((action) => action === CHECKOUT)).toBe(true);
        }
      }
      expect(CHECKOUT).toBe('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1');
    });
  });

  it('has the same commit SHAs every time', () => {
    const shas = () => blueprint().repos.map((repo) => resolveHistory(repo).map(({ sha }) => sha));

    expect(shas()).toEqual(shas());
    const seeds = () =>
      blueprint().repos.flatMap((repo) => repo.seeds.map((seed) => seedCommit(repo, seed).sha));
    expect(seeds()).toEqual(seeds());
    expect(new Set(shas().flat()).size).toBe(shas().flat().length);
  });

  it('hashes objects as git does', () => {
    const directory = mkdtempSync(join(tmpdir(), 'mishka-git-'));
    try {
      const git = (args: string[], input?: string, env: Record<string, string> = {}) =>
        execFileSync('git', args, {
          cwd: directory,
          encoding: 'utf8',
          ...(input === undefined ? {} : { input }),
          env: { PATH: process.env['PATH']!, HOME: directory, ...env },
        }).trim();
      git(['init', '-q']);

      const repo = blueprint().repos.find(({ name }) => name === 'demo-web')!;
      let parent: string | undefined;
      for (const [index, commit] of resolveHistory(repo).entries()) {
        for (const [path, text] of Object.entries(commit.files)) {
          mkdirSync(dirname(join(directory, path)), { recursive: true });
          writeFileSync(join(directory, path), text);
        }
        git(['add', '-A', '-f']);
        const tree = git(['write-tree']);
        const date = `${Math.floor(Date.parse(repo.commits[index]!.date) / 1000)} +0000`;
        const sha = git(
          ['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-F', '-'],
          commit.message,
          {
            GIT_AUTHOR_NAME: 'Mishka Sandbox',
            GIT_AUTHOR_EMAIL: 'sandbox@mishka.invalid',
            GIT_AUTHOR_DATE: date,
            GIT_COMMITTER_NAME: 'Mishka Sandbox',
            GIT_COMMITTER_EMAIL: 'sandbox@mishka.invalid',
            GIT_COMMITTER_DATE: date,
          },
        );
        expect({ tree: commit.tree, sha: commit.sha }).toEqual({ tree, sha });
        parent = sha;
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('tells a seeded branch from the branch it started as', () => {
    for (const repo of services()) {
      for (const branch of Object.keys(repo.branches)) {
        expect(seededTrees(repo, branch).has(branchBase(repo, branch).tree)).toBe(true);
      }
      for (const seed of repo.seeds) {
        expect(seededTrees(repo, seed.base).size).toBe(2);
      }
    }
  });
});
