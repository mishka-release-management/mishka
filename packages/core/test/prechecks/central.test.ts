/** Which central prechecks run for a repo, from loading the config to running the hooks. */
import { describe, expect, it } from 'vitest';
import {
  ConfigLoadError,
  createGitHubClient,
  loadConfig,
  openRelease,
  planRelease,
  type HookInput,
  type OpenReleaseOptions,
} from '../../src/index.js';
import { fakeGitHub, META } from '../helpers/fake-github.js';

const central = (precheck: string) => `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
repos:
  - { name: demo-api, repo: acme/api, source: develop, target: main }
  - { name: demo-web, repo: acme/worker, source: develop, target: main }
deploy_order: [demo-api, demo-web]
prechecks:
  - { id: feature-flags, type: command, run: check-flags.sh, label: Feature flags${precheck} }
`;

interface Ran {
  command: string;
  cwd: string | undefined;
  input: HookInput;
}

/** Opens a release with these repo files, and keeps what the hook runner was asked to run. */
async function runPrechecks(precheck: string, repoFiles: Record<string, string> = {}) {
  const github = fakeGitHub();
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: github.fetch,
    throttle: false,
  });
  const ran: Ran[] = [];
  const runHook: NonNullable<OpenReleaseOptions['runHook']> = async (hook, input, options) => {
    ran.push({ command: hook.run, cwd: options?.cwd, input });
    return { status: 'pass', summary: 'ok', label: hook.label, durationMs: 1 };
  };
  const run = async () => {
    const { config } = await loadConfig({
      readCentral: async () => ({ text: central(precheck), file: 'mishka.yml' }),
      readRepoFile: async (repo) => {
        const text = repoFiles[repo];
        return text === undefined ? null : { text, file: `${repo}:.mishka.yml` };
      },
    });
    const plan = await planRelease(client, config, { version: '1.4.0', now: new Date() });
    await openRelease(client, config, plan, { metaRepo: META, cwd: '/meta-checkout', runHook });
  };
  return { run, ran, github };
}

const ranFor = (ran: Ran[]) => ran.map(({ input }) => input.repo.name);

describe('Central prechecks per repo', () => {
  it('Precheck listed centrally', async () => {
    const { run, ran } = await runPrechecks(', repos: [demo-api]');

    await run();

    expect(ranFor(ran)).toEqual(['demo-api']);
    expect(ran[0]).toMatchObject({ command: 'check-flags.sh', cwd: '/meta-checkout' });
  });

  it('Service repo opts in', async () => {
    const { run, ran } = await runPrechecks('', {
      'acme/worker': 'version: 1\nprechecks: [feature-flags]\n',
    });

    await run();

    expect(ranFor(ran)).toEqual(['demo-web']);
    expect(ran[0]).toMatchObject({
      command: 'check-flags.sh',
      cwd: '/meta-checkout',
      input: { stage: 'precheck', repo: { name: 'demo-web', full_name: 'acme/worker' } },
    });
  });

  it('Service repo cannot change the command', async () => {
    const changed = {
      'acme/api':
        'version: 1\nprechecks: [{ type: command, run: steal.sh, label: Feature flags }]\n',
    };
    const { run, ran, github } = await runPrechecks(', repos: [demo-api]', changed);

    // The changed file is refused outright: nothing runs and nothing is written.
    await expect(run()).rejects.toBeInstanceOf(ConfigLoadError);
    expect(ran).toEqual([]);
    expect(github.writes).toEqual([]);

    const optedIn = await runPrechecks(', repos: [demo-api]', {
      'acme/api': 'version: 1\nprechecks: [feature-flags]\n',
    });
    await optedIn.run();
    expect(optedIn.ran.map(({ command }) => command)).toEqual(['check-flags.sh']);
  });
});
