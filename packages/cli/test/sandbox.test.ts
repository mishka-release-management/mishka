import { createGitHubClient, type Logger } from '@mishka/core';
import { describe, expect, it } from 'vitest';
import {
  fakeSandboxGitHub,
  type FakeOptions,
} from '../../core/test/helpers/fake-sandbox-github.js';
import { createContext } from '../src/context.js';
import type { Prompter } from '../src/prompts.js';
import { run } from '../src/program.js';

const ALL_SCOPES = ['repo', 'workflow', 'admin:org', 'project'];

/** Runs `mishka sandbox init` against a fake GitHub. */
async function mishkaSandbox(
  fake: ReturnType<typeof fakeSandboxGitHub>,
  flags: string[] = [],
  prompter?: Prompter,
) {
  let stdout = '';
  let stderr = '';
  const context = createContext({
    cwd: '/nowhere',
    env: {},
    prompter,
    output: {
      ok: (line) => (stdout += `✓ ${line}\n`),
      note: (line) => (stdout += `${line}\n`),
      fail: (line) => (stderr += `${line}\n`),
    },
    createClient: (logger: Logger) =>
      createGitHubClient({
        auth: { token: async () => 'ghs_REDACTED' },
        logger,
        fetch: fake.fetch,
        throttle: false,
      }),
  });
  const code = await run(['sandbox', 'init', fake.org, ...flags], context);
  return { code, stdout, stderr };
}

const sandbox = (options: FakeOptions = {}) =>
  fakeSandboxGitHub({ scopes: ALL_SCOPES, ...options });

describe('mishka sandbox init', () => {
  it('sets the sandbox up and says what to do next', async () => {
    const fake = sandbox();

    const result = await mishkaSandbox(fake);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain('✓ created repo demo-api');
    expect(result.stdout).toContain('✓ seeded pull request sandbox/orders-index in demo-api');
    expect(result.stdout).toContain(`The sandbox in ${fake.org} is ready.`);
    expect(result.stdout).toContain(`https://github.com/${fake.org}/demo-meta`);
    expect(result.stdout).toContain(`https://github.com/orgs/${fake.org}/projects/1`);
    expect(result.stdout).toContain('docs/sandbox.md');
    expect(fake.repo('demo-meta').topics).toContain('mishka-releases');
    // The viewer is the owner.
    expect(fake.files('demo-meta', 'main')!['mishka.yml']).toContain('@octocat');
  });

  it('App install link', async () => {
    const withApp = await mishkaSandbox(sandbox(), ['--dry-run', '--app', 'mishka-acme']);
    const without = await mishkaSandbox(sandbox(), ['--dry-run']);

    expect(withApp.stdout).toContain('https://github.com/apps/mishka-acme/installations/new');
    expect(without.stdout).toContain(
      'https://github.com/organizations/acme-sandbox/settings/installations',
    );
    expect(without.stdout).toContain('mishka app create');
    expect(without.stdout).not.toContain('https://github.com/apps/');
  });

  it('Missing token scopes', async () => {
    const fake = sandbox({ scopes: ['repo', 'workflow'] });

    const result = await mishkaSandbox(fake);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('gh auth refresh -h github.com -s admin:org,project');
    expect(fake.writes()).toEqual([]);
    // Nothing but the token was looked at.
    expect(fake.requests.map(({ path }) => path)).toEqual(['/user']);
  });

  it('goes on with a token that reports no scopes', async () => {
    const result = await mishkaSandbox(fakeSandboxGitHub(), ['--dry-run']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('would create repo demo-api');
  });

  it('Reset needs confirmation', async () => {
    const fake = sandbox();

    const result = await mishkaSandbox(fake, ['--reset']);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--yes');
    expect(fake.requests).toEqual([]);
  });

  it('resets with --yes without a terminal, and with a yes at a terminal', async () => {
    const fake = sandbox();
    await mishkaSandbox(fake);
    fake.openIssue('demo-meta', 'Release 0.1.0');

    const withFlag = await mishkaSandbox(fake, ['--reset', '--yes']);

    expect(withFlag.code).toBe(0);
    expect(fake.issues('demo-meta')[0]).toMatchObject({ state: 'closed' });

    fake.openIssue('demo-meta', 'Release 0.2.0');
    const asked: string[] = [];
    const answering = (answer: boolean): Prompter => ({
      text: async () => '',
      confirm: async (message) => {
        asked.push(message);
        return answer;
      },
    });

    const declined = await mishkaSandbox(fake, ['--reset'], answering(false));
    expect(declined.code).toBe(1);
    expect(declined.stderr).toContain('cancelled');
    expect(fake.issues('demo-meta')[1]).toMatchObject({ state: 'open' });

    const accepted = await mishkaSandbox(fake, ['--reset'], answering(true));
    expect(accepted.code).toBe(0);
    expect(asked).toHaveLength(2);
    expect(accepted.stdout).toContain('would close issue');
    expect(fake.issues('demo-meta')[1]).toMatchObject({ state: 'closed' });
  });

  it('Reset needs confirmation: --json at a terminal needs --yes, since no steps are shown', async () => {
    const fake = sandbox();
    const prompter: Prompter = {
      text: async () => '',
      confirm: async () => true,
    };

    const result = await mishkaSandbox(fake, ['--reset', '--json'], prompter);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('--yes');
    expect(fake.requests).toEqual([]);
  });

  it('does not ask for confirmation of a dry run', async () => {
    const fake = sandbox();

    const result = await mishkaSandbox(fake, ['--reset', '--dry-run']);

    expect(result.code).toBe(0);
    expect(fake.writes()).toEqual([]);
  });

  it('says the sandbox is up to date, and writes nothing, on a second run', async () => {
    const fake = sandbox();
    await mishkaSandbox(fake);
    fake.clearRequests();

    const result = await mishkaSandbox(fake);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('is up to date');
    expect(result.stdout).not.toContain('✓');
    expect(fake.writes()).toEqual([]);
  });

  it('tells a branch that moved on about --reset', async () => {
    const fake = sandbox();
    await mishkaSandbox(fake);
    fake.commit('demo-api', 'develop', { 'src/later.js': 'export {};\n' });

    const result = await mishkaSandbox(fake);

    expect(result.stdout).toContain('demo-api: develop has moved on');
    expect(result.stdout).toContain('--reset');
  });

  it('prints the steps and the summary as JSON', async () => {
    const result = await mishkaSandbox(sandbox(), ['--json', '--app', 'mishka-acme']);

    expect(result.code).toBe(0);
    const json = JSON.parse(result.stdout) as {
      steps: { description: string; done: string }[];
      upToDate: boolean;
      written: boolean;
      app: { installUrl: string };
      repos: { name: string }[];
      project: string;
    };
    expect(json.steps[0]).toEqual({
      description: 'set workflow permissions of acme-sandbox to write and approve pull requests',
      done: 'set workflow permissions of acme-sandbox to write and approve pull requests',
    });
    expect(json).toMatchObject({
      upToDate: false,
      written: true,
      app: { installUrl: 'https://github.com/apps/mishka-acme/installations/new' },
      project: 'https://github.com/orgs/acme-sandbox/projects/1',
    });
    expect(json.repos.map(({ name }) => name)).toEqual([
      'demo-meta',
      'demo-api',
      'demo-web',
      'demo-worker',
    ]);
  });

  it('Dry run', async () => {
    const fake = sandbox();

    const result = await mishkaSandbox(fake, ['--dry-run']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('would create repo demo-meta');
    expect(result.stdout).toContain('would create ruleset on demo-web');
    expect(result.stdout).toContain('Nothing was written.');
    expect(result.stdout).not.toContain('✓');
    expect(fake.writes()).toEqual([]);
  });

  it('Not an organization', async () => {
    for (const orgType of ['User', 'none'] as const) {
      const fake = sandbox({ orgType });

      const result = await mishkaSandbox(fake);

      expect(result.code).toBe(1);
      expect(result.stderr).toContain('https://github.com/account/organizations/new');
      expect(fake.writes()).toEqual([]);
    }
  });

  it('Repositories it did not create are left alone', async () => {
    const fake = sandbox();
    fake.foreignRepo('demo-web');

    const result = await mishkaSandbox(fake);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('acme-sandbox/demo-web');
    expect(fake.writes()).toEqual([]);
  });
});
