/** Deploys through the sandbox's deploy.yml, and what Mishka's protection rule answered. */
import { expect } from 'vitest';
import {
  finished,
  reviewsOf,
  startDeploy,
  waitForRun,
  type DeployRun,
  type Review,
} from '../src/deploy.js';
import { headOf } from '../src/repo.js';
import { removeProtectionRule, ensureProtectionRules } from '../src/sandbox.js';
import { serviceRepo, type Service } from '../src/settings.js';
import { waitFor } from '../src/wait.js';
import { currentRelease, openReleaseFor } from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

interface Started {
  service: Service;
  env: string;
  run: DeployRun;
}

function started(world: E2EWorld): Started {
  const deploy = world.data.deploy as Started | undefined;
  if (!deploy) throw new Error('No deploy was started in this scenario');
  return deploy;
}

async function start(
  world: E2EWorld,
  service: Service,
  env: string,
  ref = 'develop',
  fail = false,
) {
  const { suite } = world;
  const run = await startDeploy(suite.clients.user, serviceRepo(suite.settings.org, service), {
    environment: env,
    ref,
    fail,
  });
  world.data.deploy = { service, env, run } satisfies Started;
  return run;
}

async function finish(world: E2EWorld, service: Service, run: DeployRun) {
  const { suite } = world;
  return waitForRun(
    suite.clients.user,
    serviceRepo(suite.settings.org, service),
    run.id,
    finished,
    'to finish',
    suite.settings.deployWaitMs,
  );
}

async function runDeploy(
  world: E2EWorld,
  service: Service,
  env: string,
  { ref = 'develop', fail = false } = {},
) {
  await world.act();
  const done = await finish(world, service, await start(world, service, env, ref, fail));
  const want = fail ? 'failure' : 'success';
  expect(done.conclusion, `${service} deploy to ${env}: ${done.url}`).toBe(want);
  return done;
}

step('When', 'the {service} deploy to {env} runs', async (world, service: Service, env: string) => {
  await runDeploy(world, service, env);
});

// The services' deploys are independent runs in separate repos, so they run side by side:
// one runner wait instead of three.
step('When', 'the api, web and worker deploys to {env} run', async (world, env: string) => {
  await world.act();
  const services: Service[] = ['api', 'web', 'worker'];
  const done = await Promise.all(
    services.map(async (service) => {
      const run = await startDeploy(
        world.suite.clients.user,
        serviceRepo(world.suite.settings.org, service),
        { environment: env, ref: 'develop' },
      );
      return { service, run: await finish(world, service, run) };
    }),
  );
  for (const { service, run } of done) {
    expect(run.conclusion, `${service} deploy to ${env}: ${run.url}`).toBe('success');
  }
});

step(
  'Given',
  'the {service} deploy to {env} has run',
  async (world, service: Service, env: string) => {
    await currentRelease(world);
    const done = await finish(world, service, await start(world, service, env));
    expect(done.conclusion, done.url).toBe('success');
  },
);

step(
  'When',
  'the {service} deploy to {env} runs and fails',
  async (world, service: Service, env: string) => {
    await runDeploy(world, service, env, { fail: true });
  },
);

step(
  'When',
  'the {service} deploy to {env} runs from {word}',
  async (world, service: Service, env: string, ref: string) => {
    await runDeploy(world, service, env, { ref });
  },
);

step(
  'When',
  'the {service} deploy to {env} starts',
  async (world, service: Service, env: string) => {
    await world.act();
    await start(world, service, env);
  },
);

step(
  'When',
  'the {service} deploy to {env} starts from {word}',
  async (world, service: Service, env: string, ref: string) => {
    await world.act();
    await start(world, service, env, ref);
  },
);

step('When', 'the deploy run is waiting', async (world) => {
  const { service, run } = started(world);
  const { suite } = world;
  await waitForRun(
    suite.clients.user,
    serviceRepo(suite.settings.org, service),
    run.id,
    (r) => r.status === 'waiting',
    'to wait for its protection rule',
    suite.settings.deployWaitMs,
  );
});

/** Waits for Mishka's answer to the started deploy and returns it. */
async function verdict(
  world: E2EWorld,
  timeoutMs = world.suite.settings.deployWaitMs,
): Promise<Review> {
  const { service, env, run } = started(world);
  const { suite } = world;
  const repo = serviceRepo(suite.settings.org, service);
  const reviews = await waitFor(
    () => reviewsOf(suite.clients.user, repo, run.id),
    (found) => found.some((review) => review.environments.includes(env)),
    {
      what: `an answer to run ${run.id} of ${repo} for ${env} (${run.url})`,
      timeoutMs,
      intervalMs: 3000,
    },
  );
  const review = reviews.find((r) => r.environments.includes(env))!;
  world.data.review = review;
  return review;
}

step('Then', 'Mishka approves the deploy', async (world) => {
  const review = await verdict(world);
  expect(review.state, review.comment).toBe('approved');
});

step('Then', 'Mishka rejects the deploy', async (world) => {
  const review = await verdict(world);
  expect(review.state, review.comment).toBe('rejected');
});

step('Then', 'Mishka answers the deploy within a minute', async (world) => {
  const review = await verdict(world, 60_000);
  expect(['approved', 'rejected']).toContain(review.state);
});

const comment = (world: E2EWorld) => (world.data.review as Review | undefined)?.comment ?? '';

step('Then', 'the review comment mentions {string}', (world, text: string) => {
  expect(comment(world)).toContain(text);
});

step(
  'Then',
  'the review comment mentions {string} or {string}',
  (world, one: string, other: string) => {
    const text = comment(world);
    expect(text.includes(one) || text.includes(other), text).toBe(true);
  },
);

step('Then', 'the review comment does not mention {string}', (world, text: string) => {
  expect(comment(world)).not.toContain(text);
});

async function manifestSha(world: E2EWorld, service: Service, version?: string) {
  const { manifest } = version ? await openReleaseFor(world, version) : await currentRelease(world);
  const sha = manifest.repos[service]?.sha;
  if (!sha) throw new Error(`${service} is not in the manifest`);
  return sha;
}

step(
  'Then',
  "the review comment names {service}'s manifest SHA",
  async (world, service: Service) => {
    expect(comment(world)).toContain(await manifestSha(world, service));
  },
);

step(
  'Then',
  "the review comment names {service}'s manifest SHA in release {word}",
  async (world, service: Service, version: string) => {
    expect(comment(world)).toContain(await manifestSha(world, service, version));
  },
);

step(
  'Then',
  "the review comment names {service}'s manifest SHA and its main SHA",
  async (world, service: Service) => {
    const main = await headOf(
      world.suite.clients.user,
      serviceRepo(world.suite.settings.org, service),
      'main',
    );
    expect(comment(world)).toContain(`expected ${await manifestSha(world, service)}`);
    expect(comment(world)).toContain(main);
  },
);

step('Then', 'the deploy run succeeds', async (world) => {
  const { service, run } = started(world);
  const done = await finish(world, service, run);
  expect(done.conclusion, done.url).toBe('success');
});

step(
  'Given',
  "the Mishka rule is off for {service}'s {env}",
  async (world, service: Service, env: string) => {
    const { user } = world.suite.clients;
    await removeProtectionRule(user, world.suite.settings, service, env);
    world.undo(async () => {
      await ensureProtectionRules(user, world.suite.settings);
    });
  },
);
