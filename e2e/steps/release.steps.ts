/** The release issue, its gates and its record: opening, reading and ticking. */
import { listOpenIssues, readSection, type AuditEvent } from '@mishka-release/core';
import { expect } from 'vitest';
import { split } from '../src/github.js';
import {
  findItem,
  issueState,
  itemsOf,
  manifestOf,
  ofType,
  releaseIssue,
  setItem,
  subIssue,
} from '../src/release.js';
import { headOf } from '../src/repo.js';
import {
  editMetaConfig,
  ensureBotLogin,
  pullMeta,
  readMetaConfig,
  writeMetaConfig,
} from '../src/sandbox.js';
import { serviceRepo, SERVICES, type Service } from '../src/settings.js';
import { waitFor } from '../src/wait.js';
import {
  currentRelease,
  expectBodyUnchanged,
  expectNothingPosted,
  json,
  output,
  releaseEvents,
  releaseNumber,
} from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

// ---------- Which release is open ----------

async function openReleases(world: E2EWorld) {
  return listOpenIssues(world.suite.clients.user, {
    repo: world.suite.scope.metaRepo,
    label: 'release',
  });
}

step('Given', 'no release is open', async (world) => {
  const open = await openReleases(world);
  expect(
    open.map((issue) => issue.title),
    'releases still open',
  ).toEqual([]);
});

step('Then', 'no release issue exists for {word}', async (world, version: string) => {
  const open = await openReleases(world);
  expect(open.some((issue) => issue.title === `Release ${version}`)).toBe(false);
});

/** Opens the release with the CLI unless it is already open, and makes it the current one. */
async function ensureOpen(world: E2EWorld, version: string) {
  const open = await openReleases(world);
  if (!open.some((issue) => issue.title === `Release ${version}`)) {
    const result = await world.run(`mishka open ${version}`);
    expect(result.code, `mishka open ${version} failed:\n${output(world)}`).toBe(0);
  }
  return currentRelease(world, version);
}

step('Given', 'release {word} is open', async (world, version: string) => {
  await ensureOpen(world, version);
});

step('Given', 'release {word} is open in {env}', async (world, version: string, env: string) => {
  const { manifest } = await ensureOpen(world, version);
  expect(manifest.env, `release ${version}'s environment`).toBe(env);
});

step('Then', 'release {word} is now open in {env}', async (world, version: string, env: string) => {
  const { manifest } = await currentRelease(world, version);
  expect(manifest.env).toBe(env);
});

step('Given', 'release {word} is closed', async (world, version: string) => {
  const issue = await releaseIssue(world.suite.clients.user, world.suite.scope, version);
  expect(issue.state, `release ${version}`).toBe('closed');
  world.suite.version = version;
  world.suite.issue = issue.number;
});

step('Given', 'release {word} is cancelled', async (world, version: string) => {
  const open = await openReleases(world);
  if (open.some((issue) => issue.title === `Release ${version}`)) {
    const result = await world.run(`mishka cancel --version ${version} --reason "e2e: start over"`);
    expect(result.code, output(world)).toBe(0);
  }
});

step('Then', 'it has the sub-issues Prechecks, Deploy and Testing', async (world) => {
  const { suite } = world;
  for (const part of ['Prechecks', 'Deploy', 'Testing'] as const) {
    await subIssue(suite.clients.user, suite.scope, releaseNumber(world), suite.version!, part);
  }
});

step(
  'Then',
  "the manifest freezes each service's develop SHA as revision {int}",
  async (world, rev: number) => {
    const { manifest } = await currentRelease(world);
    expect(manifest.rev).toBe(rev);
    for (const service of SERVICES) {
      const head = await headOf(
        world.suite.clients.user,
        serviceRepo(world.suite.settings.org, service),
        'develop',
      );
      expect(manifest.repos[service]?.sha, service).toBe(head);
    }
  },
);

step('Given', 'the manifest is past revision {int}', async (world, rev: number) => {
  const { manifest } = await currentRelease(world);
  expect(manifest.rev).toBeGreaterThan(rev);
});

step('Then', "the manifest holds {service}'s develop SHA", async (world, service: Service) => {
  const head = await headOf(
    world.suite.clients.user,
    serviceRepo(world.suite.settings.org, service),
    'develop',
  );
  await waitFor(
    async () => (await currentRelease(world)).manifest.repos[service]?.sha,
    (sha) => sha === head,
    { what: `the manifest to hold ${service} at ${head}`, timeoutMs: world.suite.settings.waitMs },
  );
});

step(
  'Then',
  'the release.opened, manifest.revised and precheck.result events are posted by me',
  async (world) => {
    const posted = await releaseEvents(world);
    const mine = (type: AuditEvent['type']) =>
      ofType(posted, type).filter(
        (p) => p.author.toLowerCase() === world.suite.owner.toLowerCase(),
      );
    expect(mine('release.opened')).toHaveLength(1);
    expect(mine('manifest.revised').length).toBeGreaterThanOrEqual(1);
    expect(mine('precheck.result').length).toBeGreaterThanOrEqual(1);
  },
);

// ---------- The issue body ----------

step('Then', 'nothing is posted', async (world) => {
  await expectNothingPosted(world);
});

step('Then', 'the release issue body is unchanged', async (world) => {
  await expectBodyUnchanged(world);
});

step('Then', 'the release issue is closed as {string}', async (world, reason: string) => {
  const state = await issueState(
    world.suite.clients.user,
    world.suite.scope.metaRepo,
    releaseNumber(world),
  );
  expect(state.state).toBe('closed');
  expect(state.reason).toBe(reason);
});

step(
  'When',
  'I add the line {string} to the end of the release issue',
  async (world, line: string) => {
    await world.act();
    const { user } = world.suite.clients;
    const repo = world.suite.scope.metaRepo;
    const { body } = await issueState(user, repo, releaseNumber(world));
    await user.rest.issues.update({
      ...split(repo),
      issue_number: releaseNumber(world),
      body: `${body.trimEnd()}\n\n${line}\n`,
    });
  },
);

step('Then', 'the release issue still ends with {string}', async (world, line: string) => {
  const { body } = await issueState(
    world.suite.clients.user,
    world.suite.scope.metaRepo,
    releaseNumber(world),
  );
  expect(body.trimEnd().endsWith(line)).toBe(true);
});

step('When', "the App's own edits of the release issue are delivered back to it", async (world) => {
  // The edits happened in the scenario before; this only starts the watch.
  await world.act();
});

// ---------- Gates ----------

const signoff = (env: string) => `gate:${env}:signoff`;

async function signoffTicked(world: E2EWorld, env: string) {
  const { body } = await issueState(
    world.suite.clients.user,
    world.suite.scope.metaRepo,
    releaseNumber(world),
  );
  const item = findItem(body, (candidate) => candidate.id === signoff(env));
  if (!item) throw new Error(`The release issue has no ${env} sign-off box`);
  return item.checked;
}

step('Given', 'the {env} sign-off is not ticked', async (world, env: string) => {
  await currentRelease(world);
  if (await signoffTicked(world, env)) {
    await setItem(
      world.suite.clients.user,
      world.suite.scope.metaRepo,
      releaseNumber(world),
      signoff(env),
      false,
    );
  }
});

step('Then', 'the {env} sign-off box is unticked', async (world, env: string) => {
  expect(await signoffTicked(world, env)).toBe(false);
});

for (const [verb, checked] of [
  ['tick', true],
  ['untick', false],
] as const) {
  step('When', `I ${verb} the {env} sign-off box`, async (world, env: string) => {
    await world.act();
    await currentRelease(world).catch(() => undefined);
    await setItem(
      world.suite.clients.user,
      world.suite.scope.metaRepo,
      releaseNumber(world),
      signoff(env),
      checked,
    );
  });
}

step('When', 'the second account ticks the {env} sign-off box', async (world, env: string) => {
  await world.act();
  const second = world.suite.clients.second;
  if (!second) throw new Error('E2E_SECOND_GH_TOKEN is not set');
  const repo = world.suite.scope.metaRepo;
  // One box per gate: if it is ticked already, the second account unticks it first.
  if (await signoffTicked(world, env))
    await setItem(second, repo, releaseNumber(world), signoff(env), false);
  await setItem(second, repo, releaseNumber(world), signoff(env), true);
});

step('Then', 'the release issue has a {env} sign-off box', async (world, env: string) => {
  await signoffTicked(world, env);
});

interface StatusGate {
  id: string;
  status: string;
}
interface Status {
  environment: string;
  repos: { name: string; sha: string; status: string }[];
  environments: { name: string; gates: StatusGate[] }[];
}

async function status(world: E2EWorld): Promise<Status> {
  const version = world.suite.version;
  const saved = world.cli;
  const result = await world.run(`mishka status --json${version ? ` --version ${version}` : ''}`);
  const parsed = JSON.parse(result.stdout) as Status;
  // A status read for a check is not the scenario's own command.
  if (saved) world.cli = { ...saved, stderr: `${saved.stderr}\n${result.stderr}` };
  return parsed;
}

step('Given', 'every {env} gate has passed', async (world, env: string) => {
  await currentRelease(world);
  const gates = (await status(world)).environments.find((e) => e.name === env)?.gates ?? [];
  expect(
    gates.filter((gate) => gate.status === 'open'),
    `open ${env} gates`,
  ).toEqual([]);
});

step(
  'Then',
  'the status shows the {env} gate {string} as {string}',
  async (world, env: string, id: string, state: string) => {
    const gates = (await status(world)).environments.find((e) => e.name === env)?.gates ?? [];
    expect(gates.find((gate) => gate.id === id)?.status).toBe(state);
  },
);

step(
  'Then',
  "the status shows environment {string} and each service's manifest SHA",
  async (world, env: string) => {
    const shown = json<Status>(world);
    const { manifest } = await currentRelease(world);
    expect(shown.environment).toBe(env);
    for (const [name, repo] of Object.entries(manifest.repos)) {
      expect(shown.repos.find((r) => r.name === name)?.sha, name).toBe(repo.sha);
    }
  },
);

step(
  'Then',
  'the status lists {service} as {string}',
  async (world, service: Service, state: string) => {
    const shown = await status(world);
    expect(shown.repos.find((repo) => repo.name === service)?.status).toBe(state);
  },
);

step('Then', 'the log lists only {event} events, oldest first', async (world, type: string) => {
  const logged = json<AuditEvent[]>(world);
  expect(logged.length).toBeGreaterThan(0);
  expect(new Set(logged.map((event) => event.type))).toEqual(new Set([type]));
  const times = logged.map((event) => Date.parse(event.at));
  expect(times).toEqual([...times].sort((a, b) => a - b));
});

step('Then', 'the log leaves out the edited event', async (world) => {
  const edited = world.suite.notes.editedEvent as AuditEvent | undefined;
  if (!edited) throw new Error('No comment was edited in this suite');
  const logged = json<AuditEvent[]>(world);
  expect(logged.map((event) => JSON.stringify(event))).not.toContain(JSON.stringify(edited));
});

// ---------- mishka.yml ----------

async function editConfig(
  world: E2EWorld,
  message: string,
  change: Parameters<typeof editMetaConfig>[3],
) {
  const changed = await editMetaConfig(
    world.suite.clients.user,
    world.suite.settings.org,
    message,
    change,
  );
  if (changed) await pullMeta(world.suite.settings, world.suite.metaDir);
  return changed;
}

step('Given', 'release.bot is set in mishka.yml', async (world) => {
  if (await ensureBotLogin(world.suite.clients.user, world.suite.settings)) {
    await pullMeta(world.suite.settings, world.suite.metaDir);
  }
});

step('Given', 'release.bot is removed from mishka.yml', async (world) => {
  await editConfig(world, 'e2e: remove release.bot', (config) => {
    config.deleteIn(['release', 'bot']);
  });
  world.undo(async () => {
    if (await ensureBotLogin(world.suite.clients.user, world.suite.settings)) {
      await pullMeta(world.suite.settings, world.suite.metaDir);
    }
  });
});

const approver = (login: string) => `@${login}`;

async function setUatApprovers(world: E2EWorld, logins: string[]) {
  await editConfig(world, 'e2e: set the uat approvers', (config) => {
    const environments = config.get('environments') as { items: unknown[] } | undefined;
    const index = (config.toJS().environments as { name: string }[]).findIndex(
      (e) => e.name === 'uat',
    );
    if (!environments || index === -1) throw new Error('mishka.yml has no uat environment');
    config.setIn(['environments', index, 'gates', 0, 'approvers'], logins.map(approver));
  });
}

step('When', 'I add the second account to the uat approvers in mishka.yml', async (world) => {
  await world.act();
  await setUatApprovers(world, [world.suite.owner, world.suite.second!]);
});

step('Given', 'the uat approvers are me and the second account', async (world) => {
  await setUatApprovers(world, [world.suite.owner, world.suite.second!]);
});

step('Given', '{service} is removed from mishka.yml', async (world, service: Service) => {
  const { user } = world.suite.clients;
  const original = await readMetaConfig(user, world.suite.settings.org);
  await editConfig(world, `e2e: remove ${service}`, (config) => {
    const js = config.toJS() as { repos: { name: string }[]; deploy_order?: unknown[] };
    config.set(
      'repos',
      js.repos.filter((repo) => repo.name !== service),
    );
    if (js.deploy_order) {
      const order = js.deploy_order
        .map((entry) => (Array.isArray(entry) ? entry.filter((name) => name !== service) : entry))
        .filter((entry) => entry !== service && !(Array.isArray(entry) && entry.length === 0));
      config.set('deploy_order', order);
    }
  });
  world.undo(async () => {
    await writeMetaConfig(user, world.suite.settings.org, original, `e2e: put ${service} back`);
    await pullMeta(world.suite.settings, world.suite.metaDir);
  });
});

// ---------- Items in the sub-issues ----------

async function prechecksSection(world: E2EWorld, service: Service): Promise<string> {
  const { suite } = world;
  const issue = await subIssue(
    suite.clients.user,
    suite.scope,
    releaseNumber(world),
    suite.version!,
    'Prechecks',
  );
  const section = readSection(issue.body, `precheck:${service}`);
  if (section === null) throw new Error(`The Prechecks sub-issue has no section for ${service}`);
  return section;
}

step(
  'Given',
  'I tick the {service} {string} item in Prechecks',
  async (world, service: Service, label: string) => {
    const { suite } = world;
    await currentRelease(world);
    const issue = await subIssue(
      suite.clients.user,
      suite.scope,
      releaseNumber(world),
      suite.version!,
      'Prechecks',
    );
    const item = itemsOf(await prechecksSection(world, service)).find((i) =>
      i.text.includes(label),
    );
    if (!item) throw new Error(`No "${label}" box for ${service} in Prechecks`);
    await setItem(suite.clients.user, suite.scope.metaRepo, issue.number, item.id, true);
  },
);

step(
  'Then',
  'the {service} {string} item in Prechecks is ticked',
  async (world, service: Service, label: string) => {
    const item = itemsOf(await prechecksSection(world, service)).find((i) =>
      i.text.includes(label),
    );
    expect(item?.checked, `${service} "${label}"`).toBe(true);
  },
);

step(
  'Then',
  'the {service} prechecks say {string}',
  async (world, service: Service, text: string) => {
    await currentRelease(world).catch(() => undefined);
    expect(await prechecksSection(world, service)).toContain(text);
  },
);

step(
  'Then',
  'the {service} prechecks have a {string} box naming {string}',
  async (world, service: Service, label: string, name: string) => {
    await waitFor(
      async () =>
        itemsOf(await prechecksSection(world, service)).find((i) => i.text.includes(label))?.text ??
        '',
      (text) => text.includes(name),
      {
        what: `a "${label}" box for ${service} naming ${name}`,
        timeoutMs: world.suite.settings.waitMs,
      },
    );
  },
);

step(
  'Then',
  'the {service} prechecks have a {string} box',
  async (world, service: Service, label: string) => {
    const items = itemsOf(await prechecksSection(world, service));
    expect(
      items.some((i) => i.text.includes(label)),
      `${service} "${label}" box`,
    ).toBe(true);
  },
);

step(
  'Then',
  'the {service} prechecks have no {string} box',
  async (world, service: Service, label: string) => {
    await waitFor(
      async () =>
        itemsOf(await prechecksSection(world, service)).some((i) => i.text.includes(label)),
      (has) => !has,
      { what: `${service}'s "${label}" box to go`, timeoutMs: world.suite.settings.waitMs },
    );
  },
);

step('Then', 'the {service} prechecks name the removed key', async (world, service: Service) => {
  const key = world.suite.notes.removedKey as string | undefined;
  if (!key) throw new Error('No key was removed in this suite');
  await waitFor(
    () => prechecksSection(world, service),
    (text) => text.includes(key),
    {
      what: `${service}'s prechecks to name ${key}`,
      timeoutMs: world.suite.settings.waitMs,
    },
  );
});

step(
  'Then',
  "each service's prechecks link to the compare of main and its manifest SHA",
  async (world) => {
    const { manifest } = await currentRelease(world);
    for (const service of SERVICES) {
      const sha = manifest.repos[service]?.sha;
      expect(await prechecksSection(world, service), service).toContain(
        `https://github.com/${serviceRepo(world.suite.settings.org, service)}/compare/main...${sha}`,
      );
    }
  },
);

async function deployBody(world: E2EWorld) {
  const { suite } = world;
  return (
    await subIssue(suite.clients.user, suite.scope, releaseNumber(world), suite.version!, 'Deploy')
  ).body;
}

step(
  'Then',
  'the {service} deploy item for {env} is ticked',
  async (world, service: Service, env: string) => {
    await waitFor(
      async () =>
        findItem(await deployBody(world), (i) => i.id === `deploy:${env}:${service}`)?.checked,
      (checked) => checked === true,
      {
        what: `the ${service} ${env} deploy box to be ticked`,
        timeoutMs: world.suite.settings.waitMs,
      },
    );
  },
);

step(
  'Then',
  'the {service} deploy item for {env} is not ticked',
  async (world, service: Service, env: string) => {
    const item = findItem(await deployBody(world), (i) => i.id === `deploy:${env}:${service}`);
    expect(item?.checked ?? false).toBe(false);
  },
);

step(
  'Then',
  'the Deploy sub-issue has a {env} item for each service',
  async (world, env: string) => {
    const body = await deployBody(world);
    for (const service of SERVICES) {
      expect(
        findItem(body, (i) => i.id === `deploy:${env}:${service}`),
        `${service} ${env}`,
      ).toBeDefined();
    }
  },
);

step('Then', 'the Deploy sub-issue has no item for {service}', async (world, service: Service) => {
  const body = await deployBody(world);
  expect(itemsOf(body).filter((i) => i.id.endsWith(`:${service}`))).toEqual([]);
});

step(
  'Then',
  'the Testing sub-issue lists that pull request under {service} as added mid-release',
  async (world, service: Service) => {
    const number = world.suite.notes.mergedPull as number | undefined;
    if (!number) throw new Error('No pull request was merged in this scenario');
    const { suite } = world;
    await waitFor(
      async () =>
        (
          await subIssue(
            suite.clients.user,
            suite.scope,
            releaseNumber(world),
            suite.version!,
            'Testing',
          )
        ).body
          .split('\n')
          .find((line) => line.includes(`mishka:item testing:${service}:${number} `)) ?? '',
      (line) => line.includes('added mid-release'),
      { what: `PR #${number} in Testing, added mid-release`, timeoutMs: suite.settings.waitMs },
    );
  },
);

step(
  'Then',
  'the release records a backmerge item for {service}',
  async (world, service: Service) => {
    const body = `${(await issueState(world.suite.clients.user, world.suite.scope.metaRepo, releaseNumber(world))).body}\n${await deployBody(world)}`;
    const items = itemsOf(body).filter((i) => i.id.includes('backmerge') && i.id.includes(service));
    expect(items.length, `backmerge items for ${service}`).toBe(1);
  },
);

step(
  'Given',
  "I change {service}'s SHA in the release issue's manifest to its main SHA",
  async (world, service: Service) => {
    const { user } = world.suite.clients;
    const repo = world.suite.scope.metaRepo;
    const number = releaseNumber(world);
    const { body } = await issueState(user, repo, number);
    const manifest = manifestOf(body, repo, number);
    const sha = manifest?.repos[service]?.sha;
    if (!sha) throw new Error(`No ${service} in the manifest`);
    const main = await headOf(user, serviceRepo(world.suite.settings.org, service), 'main');
    const [first, ...rest] = body.split('\n');
    await user.rest.issues.update({
      ...split(repo),
      issue_number: number,
      body: [first!.replace(sha, main), ...rest].join('\n'),
    });
    world.undo(async () => {
      await user.rest.issues.update({ ...split(repo), issue_number: number, body });
    });
  },
);
