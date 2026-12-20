/** The setup tools (suite F) and the trust cases that edit or forge comments (E3, E4). */
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parseEventComment, type AuditEvent } from '@mishka-release/core';
import { expect } from 'vitest';
import { split } from '../src/github.js';
import { comments } from '../src/release.js';
import {
  cloneMeta,
  ensureBotLogin,
  ensureProtectionRules,
  guardSandbox,
  resetSandbox,
} from '../src/sandbox.js';
import { metaRepo, serviceRepo, SERVICES, type Service } from '../src/settings.js';
import { currentRelease, releaseNumber } from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

const run = promisify(execFile);

/** The App's credentials as `mishka app create` writes them. */
function appDotEnv(world: E2EWorld): string {
  const { app } = world.suite.settings;
  const quoted = (value: string) => JSON.stringify(value.replace(/\r?\n/g, '\\n'));
  return [
    `MISHKA_APP_ID=${app.id}`,
    `MISHKA_PRIVATE_KEY=${quoted(app.privateKey)}`,
    `MISHKA_WEBHOOK_SECRET=${quoted(app.webhookSecret)}`,
    '',
  ].join('\n');
}

step(
  'Given',
  "the App's credentials are in a .env file in the meta repo checkout",
  async (world) => {
    const file = join(world.suite.metaDir, '.env');
    await writeFile(file, appDotEnv(world), { mode: 0o600 });
    world.undo(() => rm(file, { force: true }));
  },
);

step(
  'Given',
  "{service} is left out of the App's installation",
  async (world, service: Service) => {
    const { user, app } = world.suite.clients;
    const repo = serviceRepo(world.suite.settings.org, service);
    const { data: installation } = await app.rest.apps.getRepoInstallation(split(repo));
    const { data: target } = await user.rest.repos.get(split(repo));
    try {
      await user.rest.apps.removeRepoFromInstallationForAuthenticatedUser({
        installation_id: Number(installation.id),
        repository_id: Number(target.id),
      });
    } catch (error) {
      const status = (error as { status?: number }).status;
      // An installation on all repositories cannot leave one out through the API.
      if (status === 422 || status === 403) {
        world.context.skip(
          `the App's installation cannot leave out ${repo} through the API (HTTP ${status}); run F3 and F4 by hand`,
        );
      }
      throw error;
    }
    world.undo(async () => {
      await user.rest.apps.addRepoToInstallationForAuthenticatedUser({
        installation_id: Number(installation.id),
        repository_id: Number(target.id),
      });
    });
  },
);

step(
  'Given',
  'my local mishka.yml lists {string} in deploy_order and gives {service} the source branch {string}',
  async (world, unknown: string, service: Service, branch: string) => {
    const file = join(world.suite.metaDir, 'mishka.yml');
    const original = await readFile(file, 'utf8');
    const { parseDocument } = await import('yaml');
    const config = parseDocument(original);
    const order = (config.toJS().deploy_order ?? []) as unknown[];
    config.set('deploy_order', [...order, unknown]);
    const index = (config.toJS().repos as { name: string }[]).findIndex(
      (repo) => repo.name === service,
    );
    config.setIn(['repos', index, 'source'], branch);
    await writeFile(file, config.toString());
    world.undo(() => writeFile(file, original));
  },
);

step('Given', "a folder that already holds an App's .env", async (world) => {
  const folder = await mkdtemp(join(tmpdir(), 'mishka-e2e-app-'));
  const text =
    'MISHKA_APP_ID=1\nMISHKA_PRIVATE_KEY="not-a-real-key"\nMISHKA_WEBHOOK_SECRET="not-a-real-secret"\n';
  await writeFile(join(folder, '.env'), text);
  world.data.folder = folder;
  world.data.folderEnv = text;
  world.undo(() => rm(folder, { recursive: true, force: true }));
});

step('Then', 'the .env in that folder is unchanged', async (world) => {
  const text = await readFile(join(world.data.folder as string, '.env'), 'utf8');
  expect(text).toBe(world.data.folderEnv);
});

// ---------- The sandbox tool ----------

async function sandboxTool(world: E2EWorld, args: string[]) {
  const { settings } = world.suite;
  const cli = join(settings.sandboxSetupDir, 'dist', 'cli.js');
  try {
    const { stdout, stderr } = await run(process.execPath, [cli, ...args], {
      env: { ...process.env, GH_TOKEN: settings.token },
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof failed.code === 'number' ? failed.code : 1,
      stdout: failed.stdout ?? '',
      stderr: failed.stderr ?? '',
    };
  }
}

step('When', "I run the sandbox tool's init without --reset", async (world) => {
  await world.act();
  world.data.sandbox = await sandboxTool(world, [
    'init',
    world.suite.settings.org,
    '--app',
    world.suite.settings.app.slug,
  ]);
});

step('Then', 'the sandbox tool exits with code {int}', (world, code: number) => {
  const result = world.data.sandbox as { code: number; stdout: string; stderr: string };
  expect(result.code, `${result.stdout}\n${result.stderr}`).toBe(code);
});

step('Then', 'the sandbox tool says the sandbox is up to date', (world) => {
  const result = world.data.sandbox as { stdout: string; stderr: string };
  expect(`${result.stdout}\n${result.stderr}`).toMatch(/up to date/i);
});

step('When', 'I reset the sandbox', async (world) => {
  await world.act();
  await guardSandbox(world.suite.clients.user, world.suite.settings.org);
  await resetSandbox(world.suite.settings);
});

step('Then', 'no issue is open in the meta repo', async (world) => {
  const { data: open } = await world.suite.clients.user.rest.issues.listForRepo({
    ...split(metaRepo(world.suite.settings.org)),
    state: 'open',
    per_page: 100,
  });
  expect(open.map((issue) => issue.title)).toEqual([]);
});

step('Then', 'the App is still installed on every sandbox repo', async (world) => {
  const { app } = world.suite.clients;
  const { org } = world.suite.settings;
  for (const repo of [metaRepo(org), ...SERVICES.map((service) => serviceRepo(org, service))]) {
    await app.rest.apps.getRepoInstallation(split(repo));
  }
});

step('When', 'the test-bed preconditions are applied', async (world) => {
  const { suite } = world;
  await ensureBotLogin(suite.clients.user, suite.settings);
  await ensureProtectionRules(suite.clients.user, suite.settings);
  // The reset rewound the meta repo, so the old checkout cannot fast-forward: clone it again.
  await suite.removeMeta();
  const meta = await cloneMeta(suite.settings);
  suite.metaDir = meta.dir;
  suite.removeMeta = meta.remove;
  delete suite.issue;
  delete suite.version;
});

// ---------- Edited and forged events ----------

step('Given', 'I have edited the text of one of my precheck.result comments', async (world) => {
  const { user } = world.suite.clients;
  const repo = world.suite.scope.metaRepo;
  await currentRelease(world);
  const mine = (await comments(user, repo, releaseNumber(world))).find((comment) => {
    if (comment.author.toLowerCase() !== world.suite.owner.toLowerCase()) return false;
    try {
      return parseEventComment(comment)?.type === 'precheck.result';
    } catch {
      return false;
    }
  });
  if (!mine) throw new Error('None of my comments records a precheck.result');
  const [header, ...rest] = mine.body.split('\n');
  await user.rest.issues.updateComment({
    ...split(repo),
    comment_id: mine.id,
    body: [header, ...rest, '', 'Edited by hand.'].join('\n'),
  });
  world.suite.notes.editedEvent = parseEventComment(mine) as AuditEvent;
  world.suite.notes.editedComment = mine.url;
});

step(
  'When',
  'the second account posts a copy of the gate.waived comment for prod',
  async (world) => {
    await world.act();
    const { user, second } = world.suite.clients;
    if (!second) throw new Error('E2E_SECOND_GH_TOKEN is not set');
    const repo = world.suite.scope.metaRepo;
    const waived = (await comments(user, repo, releaseNumber(world))).find((comment) => {
      try {
        return parseEventComment(comment)?.type === 'gate.waived';
      } catch {
        return false;
      }
    });
    if (!waived) throw new Error('No gate.waived comment to copy');
    const [header] = waived.body.split('\n');
    const forged = header!.replace('"environment":"uat"', '"environment":"prod"');
    const { data } = await second.rest.issues.createComment({
      ...split(repo),
      issue_number: releaseNumber(world),
      body: forged,
    });
    world.suite.notes.forgedComment = data.html_url;
  },
);
