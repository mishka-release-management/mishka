/** Suite setup: the reset and the S3 and S4 preconditions, with recorded fixtures. */
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppRunner } from '../src/app.js';
import {
  ensureBotLogin,
  ensureProtectionRules,
  prepareSuite,
  resetSandbox,
} from '../src/sandbox.js';
import { preflight, PreflightError } from '../src/preflight.js';
import { readSettings, REPO_ROOT, SERVICES } from '../src/settings.js';
import { fakeClient, fakeFetch, fixture, type Recorded } from './fake.js';

const ENV = {
  E2E_ORG: 'mishka-demo',
  E2E_GH_TOKEN: 'ghp_REDACTED',
  E2E_APP_ID: '12345',
  E2E_APP_SLUG: 'mishka-mishka-demo',
  E2E_APP_PRIVATE_KEY: 'not-a-real-key',
  E2E_WEBHOOK_SECRET: 'not-a-real-secret',
};

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A stand-in for the sandbox tool that records its arguments and exits with `code`. */
async function fakeSandboxTool(code: number) {
  const dir = await mkdtemp(join(tmpdir(), 'e2e-sandbox-'));
  temporary.push(dir);
  await mkdir(join(dir, 'dist'));
  const script = join(dir, 'dist', 'cli.js');
  await writeFile(
    script,
    `require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'args.json'))}, JSON.stringify(process.argv.slice(2)));
if (${code}) { process.stderr.write('demo-api: rewind refused'); process.exit(${code}); }\n`,
  );
  await writeFile(join(dir, 'package.json'), '{"type":"commonjs"}');
  await chmod(script, 0o755);
  return dir;
}

const settingsWith = (sandboxSetupDir: string) =>
  readSettings({ ...ENV, E2E_SANDBOX_SETUP_DIR: sandboxSetupDir });

const contents = (text: string): Recorded => ({
  status: 200,
  body: { type: 'file', sha: 'blob-1', content: Buffer.from(text).toString('base64') },
});

describe('Known starting state', () => {
  it("Reset before a suite: runs the sandbox tool's reset for the org with the App", async () => {
    const dir = await fakeSandboxTool(0);
    await resetSandbox(settingsWith(dir));
    const args = JSON.parse(await readFile(join(dir, 'args.json'), 'utf8')) as string[];
    expect(args).toEqual([
      'init',
      'mishka-demo',
      '--reset',
      '--yes',
      '--app',
      'mishka-mishka-demo',
    ]);
  });

  it('Setup fails: a failed reset stops the suite with its error before any write', async () => {
    const dir = await fakeSandboxTool(1);
    const { fetch, calls } = fakeFetch({
      'GET /repos/mishka-demo/demo-meta/topics': fixture('topics-sandbox.json'),
    });
    await expect(prepareSuite(await fakeClient(fetch), settingsWith(dir))).rejects.toThrow(
      /Sandbox reset failed: demo-api: rewind refused/,
    );
    expect(calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  it('Bot login set: sets release.bot to the App, and a second run makes no commit', async () => {
    let text = 'release:\n  owners: [octo]\n# keep this comment\n';
    const { fetch, calls } = fakeFetch({
      'GET /repos/mishka-demo/demo-meta/contents/mishka.yml': () => contents(text),
      'PUT /repos/mishka-demo/demo-meta/contents/mishka.yml': () => ({ status: 200, body: {} }),
    });
    const client = await fakeClient(fetch);
    const settings = settingsWith('../sandbox-setup');

    expect(await ensureBotLogin(client, settings)).toBe(true);
    const put = calls.find((call) => call.method === 'PUT')!.body as {
      content: string;
      sha: string;
    };
    text = Buffer.from(put.content, 'base64').toString('utf8');
    expect(text).toContain('bot: mishka-mishka-demo[bot]');
    expect(text).toContain('# keep this comment');
    expect(put.sha).toBe('blob-1');

    expect(await ensureBotLogin(client, settings)).toBe(false);
    expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  });

  it('Protection rule on: adds the App to all six environments, and a second run adds none', async () => {
    const rules = new Map<string, number[]>();
    const routes: Record<string, () => Recorded> = {};
    for (const service of SERVICES) {
      for (const env of ['uat', 'prod']) {
        const path = `/repos/mishka-demo/demo-${service}/environments/${env}/deployment_protection_rules`;
        routes[`GET ${path}`] = () => ({
          status: 200,
          body: {
            total_count: rules.get(path)?.length ?? 0,
            custom_deployment_protection_rules: (rules.get(path) ?? []).map((id) => ({
              id: 1,
              enabled: true,
              app: { id, slug: 'mishka-mishka-demo' },
            })),
          },
        });
        routes[`POST ${path}`] = () => {
          rules.set(path, [...(rules.get(path) ?? []), 12345]);
          return { status: 201, body: {} };
        };
      }
    }
    const { fetch, calls } = fakeFetch(routes);
    const client = await fakeClient(fetch);
    const settings = settingsWith('../sandbox-setup');

    expect(await ensureProtectionRules(client, settings)).toBe(6);
    const posts = calls.filter((call) => call.method === 'POST');
    expect(posts.map((call) => call.body)).toEqual(Array(6).fill({ integration_id: 12345 }));
    expect(await ensureProtectionRules(client, settings)).toBe(0);
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(6);
  });
});

describe('Sandbox tool path', () => {
  it('resolves a relative path from the e2e folder, so ../../ is the repos folder', () => {
    const dir = settingsWith('../../mishka-demo/sandbox-setup').sandboxSetupDir;
    expect(dir).toBe(resolve(REPO_ROOT, '..', 'mishka-demo', 'sandbox-setup'));
  });

  it('expands ~ to the home folder', () => {
    expect(settingsWith('~/Repos/mishka-demo/sandbox-setup').sandboxSetupDir).toBe(
      join(homedir(), 'Repos', 'mishka-demo', 'sandbox-setup'),
    );
  });

  it('Setup fails: names the path and the fix when the sandbox tool is not there', async () => {
    await expect(resetSandbox(settingsWith('/nowhere/sandbox-setup'))).rejects.toThrow(
      /no built sandbox tool at \/nowhere\/sandbox-setup\/dist\/cli\.js.*E2E_SANDBOX_SETUP_DIR/,
    );
  });
});

describe('Local use', () => {
  it('One case against a running App: attach mode never starts or stops the App', async () => {
    const app = createAppRunner(
      readSettings({ ...ENV, E2E_SANDBOX_SETUP_DIR: '.', E2E_APP: 'attach' }),
    );
    expect(app.owned).toBe(false);
    await expect(app.start()).resolves.toBeUndefined();
    await expect(app.stop()).rejects.toThrow(/started by `up`/);
  });
});

describe('Preflight', () => {
  const env = { ...ENV, E2E_SANDBOX_SETUP_DIR: '/tools/sandbox-setup' };
  const everything = () => true;

  it('passes when the builds, the sandbox tool and cloudflared are there', async () => {
    await expect(
      preflight(env, { check: async () => true, exists: everything }),
    ).resolves.toMatchObject({
      org: 'mishka-demo',
    });
  });

  it('fails the whole run at once, naming cloudflared and how to install it', async () => {
    const run = preflight(env, {
      check: async (command) => command !== 'cloudflared',
      exists: everything,
    });
    await expect(run).rejects.toThrow(PreflightError);
    await expect(
      preflight(env, { check: async (command) => command !== 'cloudflared', exists: everything }),
    ).rejects.toThrow(/brew install cloudflared/);
  });

  it('lists every problem together', async () => {
    const error = (await preflight(env, { check: async () => false, exists: () => false }).then(
      () => undefined,
      (caught: unknown) => caught,
    )) as Error;
    expect(error.message).toMatch(/mishka CLI is not built/);
    expect(error.message).toMatch(/No built sandbox tool at \/tools\/sandbox-setup/);
    expect(error.message).toMatch(/cloudflared/);
    expect(error.message).toMatch(/The App is not built/);
  });

  it('does not need cloudflared when attached to an App started by up', async () => {
    await expect(
      preflight({ ...env, E2E_APP: 'attach' }, { check: async () => false, exists: everything }),
    ).resolves.toBeDefined();
  });

  it('Missing setting: reports the setting before checking anything else', async () => {
    const check = async () => {
      throw new Error('should not probe');
    };
    await expect(preflight({ ...env, E2E_ORG: '' }, { check, exists: everything })).rejects.toThrow(
      /E2E_ORG/,
    );
  });
});
