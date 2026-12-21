/**
 * The suite and scenario state, and the hooks that set a suite up and tear it down. A suite is
 * one feature file: it starts from a reset sandbox, with its own App and tunnel.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AfterAll, Before, BeforeAll, QuickPickleWorld, setWorldConstructor } from 'quickpickle';
import { createAppRunner, LOCAL_URL, waitHealthy, type AppRunner } from '../src/app.js';
import { runCli, type CliResult } from '../src/cli.js';
import { createClients, loginOf, type Clients } from '../src/github.js';
import type { ReleaseScope } from '../src/release.js';
import { comments as listIssueComments } from '../src/release.js';
import {
  cloneMeta,
  ensureBotLogin,
  ensureProtectionRules,
  guardSandbox,
  resetSandbox,
} from '../src/sandbox.js';
import { Timings } from '../src/timing.js';
import {
  botLogin,
  loadEnvFile,
  metaRepo,
  readSettings,
  REPO_ROOT,
  type Settings,
} from '../src/settings.js';
import { pointWebhook, startTunnel, tunnelFetch, type Tunnel } from '../src/tunnel.js';

export interface Suite {
  settings: Settings;
  clients: Clients;
  scope: ReleaseScope;
  /** The test user's login, the release owner. */
  owner: string;
  /** The second account's login, when its token is set. */
  second?: string;
  app: AppRunner;
  tunnel?: Tunnel;
  /** The CLI's working directory: a clone of the meta repo. */
  metaDir: string;
  removeMeta(): Promise<void>;
  /** The release the scenarios are working on, once one is opened. */
  version?: string;
  issue?: number;
  /** Anything a scenario leaves for a later one in the same feature. */
  notes: Record<string, unknown>;
}

interface Common {
  info: { feature: string; tags: string[] };
  suite?: Suite;
}

export class E2EWorld extends QuickPickleWorld {
  /** The last CLI run of this scenario. */
  cli?: CliResult;
  /** The release issue before the scenario's first action, for "nothing is posted". */
  baseline?: { issue: number; comments: number; ids: Set<number>; body: string };
  /** Undone after the scenario, passed or failed, newest first. */
  cleanups: (() => Promise<void>)[] = [];

  get suite(): Suite {
    const suite = (this.common as unknown as Common).suite;
    if (!suite) throw new Error('The suite was not set up; see the error from its BeforeAll');
    return suite;
  }

  /** Marks the start of the scenario's action: the first call records the baseline. */
  async act(): Promise<void> {
    if (!this.baseline) await this.snapshot();
  }

  /** Runs the CLI in the meta repo checkout. `$ORG` in the line is the sandbox org. */
  async run(
    line: string,
    { cwd = this.suite.metaDir, env = {} }: { cwd?: string; env?: Record<string, string> } = {},
  ): Promise<CliResult> {
    const { suite } = this;
    this.cli = await runCli(line.replaceAll('$ORG', suite.settings.org), {
      cwd,
      token: suite.settings.token,
      env,
    });
    return this.cli;
  }

  /** Records the release issue's comments and body, if a release is known. */
  async snapshot(): Promise<void> {
    const { suite } = this;
    if (suite.issue === undefined) return;
    const { user } = suite.clients;
    const [all, issue] = await Promise.all([
      listIssueComments(user, suite.scope.metaRepo, suite.issue),
      user.rest.issues.get({
        owner: suite.settings.org,
        repo: 'demo-meta',
        issue_number: suite.issue,
      }),
    ]);
    this.baseline = {
      issue: suite.issue,
      comments: all.length,
      ids: new Set(all.map((comment) => comment.id)),
      body: issue.data.body ?? '',
    };
  }

  /**
   * Registers an undo step that runs when the scenario finishes, passed or failed, newest
   * first. QuickPickle's After hooks are skipped when a step fails, so this uses Vitest's.
   */
  undo(step: () => Promise<void>): void {
    if (this.cleanups.length === 0) {
      this.context.onTestFinished(async () => {
        const failures: unknown[] = [];
        for (const cleanup of this.cleanups) {
          try {
            await cleanup();
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length) throw new AggregateError(failures, 'Undoing the scenario failed');
      });
    }
    this.cleanups.unshift(step);
  }
}

setWorldConstructor(E2EWorld);

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

BeforeAll(async (common: Common) => {
  loadEnvFile();
  const settings = readSettings();
  const timings = new Timings();
  const clients = await timings.time('logins', async () => createClients(settings));
  const [owner, second] = await timings.time('logins', () =>
    Promise.all([
      loginOf(clients.user),
      clients.second ? loginOf(clients.second) : Promise.resolve(undefined),
    ]),
  );
  const app = createAppRunner(settings);

  let tunnel: Tunnel | undefined;
  if (app.owned) {
    // The App and the tunnel start side by side; the health check waits for both.
    [, tunnel] = await timings.time('app + tunnel', () =>
      Promise.all([app.start(), startTunnel()]),
    );
    // The App itself first, so a broken App is not blamed on the tunnel.
    await timings.time('health', () => waitHealthy(LOCAL_URL, app));
    await timings.time('webhook', () => pointWebhook(clients.app, tunnel!.url));
    await timings.time('tunnel health', () =>
      waitHealthy(tunnel!.url, app, { fetch: tunnelFetch }),
    );
  } else {
    await timings.time('health', () => waitHealthy(LOCAL_URL, app));
  }

  await timings.time('guard', () => guardSandbox(clients.user, settings.org));
  if (settings.reset) await timings.time('reset', () => resetSandbox(settings));
  await timings.time('preconditions', () =>
    Promise.all([
      ensureBotLogin(clients.user, settings),
      ensureProtectionRules(clients.user, settings),
    ]),
  );
  const meta = await timings.time('clone', () => cloneMeta(settings));
  console.log(
    timings.summary(
      `[${common.info.feature}] setup${settings.reset ? '' : ' (no reset: E2E_RESET=false)'}`,
    ),
  );
  common.suite = {
    settings,
    clients,
    scope: { metaRepo: metaRepo(settings.org), owner, bot: botLogin(settings) },
    owner,
    ...(second ? { second } : {}),
    app,
    ...(tunnel ? { tunnel } : {}),
    metaDir: meta.dir,
    removeMeta: meta.remove,
    notes: {},
  };
});

AfterAll(async (common: Common) => {
  const suite = common.suite;
  if (!suite) return;
  const reports = join(REPO_ROOT, 'e2e', 'reports');
  await mkdir(reports, { recursive: true });
  await writeFile(join(reports, `${slug(common.info.feature)}.app.log`), await suite.app.logs());
  await suite.tunnel?.stop();
  if (suite.app.owned) await suite.app.stop();
  await suite.removeMeta();
});

/** Why a scenario with these tags cannot run here, or nothing when it can. */
export function skipReason(
  tags: readonly string[],
  { hasSecondAccount, ownsApp }: { hasSecondAccount: boolean; ownsApp: boolean },
): string | undefined {
  if (tags.includes('@second-account') && !hasSecondAccount)
    return 'E2E_SECOND_GH_TOKEN is not set';
  if (tags.includes('@owns-app') && !ownsApp) {
    return 'the App was started by `up`, so this run cannot stop it';
  }
  return undefined;
}

Before(async (world: E2EWorld) => {
  const reason = skipReason(world.info.tags, {
    hasSecondAccount: world.suite.settings.secondToken !== undefined,
    ownsApp: world.suite.app.owned,
  });
  if (reason) world.context.skip(reason);
});
