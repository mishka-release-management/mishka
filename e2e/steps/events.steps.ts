/** The audit record: which events were posted, by whom, and how many. */
import { expect } from 'vitest';
import { ofType, type EventOf, type EventType } from '../src/release.js';
import { headOf } from '../src/repo.js';
import { serviceRepo, type Service } from '../src/settings.js';
import { waitFor } from '../src/wait.js';
import { currentRelease, expectEvents, releaseEvents } from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

/** Events that carry an environment: gate.passed, gate.waived, signoff.ignored. */
const forEnv = (env: string) => (event: { environment?: string }) => event.environment === env;

// ---------- Recorded, by anyone trusted ----------

step(
  'Then',
  'exactly one {event} event for {env} is recorded',
  async (world, type: EventType, env: string) => {
    await expectEvents(world, type, forEnv(env) as (e: EventOf<typeof type>) => boolean, {
      what: `${type} event for ${env}`,
    });
  },
);

step('Then', 'exactly one {event} event is recorded', async (world, type: EventType) => {
  await expectEvents(world, type, () => true, { what: `${type} event` });
});

const deployRun =
  (service: Service, env: string, conclusion?: string) => (event: EventOf<'deploy.run'>) =>
    event.repo === service &&
    event.environment === env &&
    (conclusion === undefined || event.conclusion === conclusion);

step(
  'Then',
  'exactly one deploy.run event for {service} to {env} with conclusion {string} is recorded',
  async (world, service: Service, env: string, conclusion: string) => {
    await expectEvents(world, 'deploy.run', deployRun(service, env, conclusion), {
      what: `deploy.run for ${service} to ${env} (${conclusion})`,
    });
  },
);

step(
  'Then',
  'exactly one gate.waived event for {env} with reason {string} is recorded',
  async (world, env: string, reason: string) => {
    await expectEvents(world, 'gate.waived', (e) => e.environment === env && e.reason === reason, {
      what: `gate.waived for ${env}`,
    });
  },
);

step(
  'Then',
  'exactly one release.cancelled event with reason {string} is recorded',
  async (world, reason: string) => {
    await expectEvents(world, 'release.cancelled', (e) => e.reason === reason, {
      what: 'release.cancelled',
    });
  },
);

step(
  'Then',
  'exactly one backmerge.required event for {service} is recorded, listing {int} commits',
  async (world, service: Service, commits: number) => {
    const [found] = await expectEvents(world, 'backmerge.required', (e) => e.repo === service, {
      what: `backmerge.required for ${service}`,
    });
    expect(found!.event.commits).toHaveLength(commits);
  },
);

// ---------- Posted by the bot during this scenario ----------

step(
  'Then',
  'the bot posts exactly one {event} event for {env}',
  async (world, type: EventType, env: string) => {
    await expectEvents(world, type, forEnv(env) as (e: EventOf<typeof type>) => boolean, {
      by: 'bot',
      since: 'baseline',
      what: `${type} event for ${env} by the bot`,
    });
  },
);

step(
  'Then',
  'the bot posts exactly one deploy.run event for {service} to {env} with conclusion {string}',
  async (world, service: Service, env: string, conclusion: string) => {
    await expectEvents(world, 'deploy.run', deployRun(service, env, conclusion), {
      by: 'bot',
      since: 'baseline',
      what: `deploy.run for ${service} to ${env} (${conclusion}) by the bot`,
    });
  },
);

const namingOnly = (service: Service) => (event: EventOf<'manifest.revised'>) =>
  event.repos.length === 1 && event.repos[0]!.repo === service;

step(
  'Then',
  'the bot posts exactly one manifest.revised event naming only {service}',
  async (world, service: Service) => {
    await expectEvents(world, 'manifest.revised', namingOnly(service), {
      by: 'bot',
      since: 'baseline',
      what: `manifest.revised naming only ${service}, by the bot`,
    });
  },
);

step(
  'Then',
  'the bot posts precheck.result events for {service} only',
  async (world, service: Service) => {
    const seen = world.baseline!.ids;
    const fresh = await waitFor(
      async () =>
        ofType(await releaseEvents(world), 'precheck.result').filter(
          (p) =>
            !seen.has(p.comment.id) &&
            p.author.toLowerCase() === world.suite.scope.bot.toLowerCase(),
        ),
      (found) => found.length > 0,
      { what: `precheck.result events by the bot`, timeoutMs: world.suite.settings.waitMs },
    );
    expect(new Set(fresh.map((p) => p.event.repo))).toEqual(new Set([service]));
  },
);

step(
  'Then',
  'the bot posts exactly one deploy.mismatch event for {service} to {env} with the main and manifest SHAs',
  async (world, service: Service, env: string) => {
    const { manifest } = await currentRelease(world);
    const expected = manifest.repos[service]?.sha;
    const main = await headOf(
      world.suite.clients.user,
      serviceRepo(world.suite.settings.org, service),
      'main',
    );
    await expectEvents(
      world,
      'deploy.mismatch',
      (e) =>
        e.repo === service &&
        e.environment === env &&
        e.deployed_sha === main &&
        e.manifest_sha === expected,
      { by: 'bot', since: 'baseline', what: `deploy.mismatch for ${service} to ${env}` },
    );
  },
);

step(
  'Then',
  'a second deploy.run event for {service} to {env} is posted by me',
  async (world, service: Service, env: string) => {
    await expectEvents(world, 'deploy.run', deployRun(service, env), {
      by: 'owner',
      since: 'baseline',
      what: `a deploy.run for ${service} to ${env} by the CLI`,
    });
  },
);

// ---------- Already recorded by the bot ----------

async function botHas(
  world: E2EWorld,
  what: string,
  match: (posted: Awaited<ReturnType<typeof releaseEvents>>[number]) => boolean,
) {
  const bot = world.suite.scope.bot.toLowerCase();
  await waitFor(
    async () =>
      (await releaseEvents(world)).filter((p) => p.author.toLowerCase() === bot && match(p)),
    (found) => found.length > 0,
    { what: `the bot to have recorded ${what}`, timeoutMs: world.suite.settings.waitMs },
  );
}

step(
  'Given',
  'the bot has recorded a {event} event for {env}',
  async (world, type: EventType, env: string) => {
    await currentRelease(world);
    await botHas(
      world,
      `${type} for ${env}`,
      (p) => p.event.type === type && (p.event as { environment?: string }).environment === env,
    );
  },
);

step(
  'Given',
  'the bot has recorded a deploy.run event for {service} to {env}',
  async (world, service: Service, env: string) => {
    await currentRelease(world);
    await botHas(
      world,
      `deploy.run for ${service} to ${env}`,
      (p) => p.event.type === 'deploy.run' && deployRun(service, env)(p.event),
    );
  },
);

step(
  'Given',
  'the bot has posted a manifest.revised event naming only {service}',
  async (world, service: Service) => {
    const head = await headOf(
      world.suite.clients.user,
      serviceRepo(world.suite.settings.org, service),
      'develop',
    );
    await botHas(
      world,
      `manifest.revised for ${service} at ${head}`,
      (p) =>
        p.event.type === 'manifest.revised' &&
        namingOnly(service)(p.event) &&
        p.event.repos[0]!.new_sha === head,
    );
  },
);
