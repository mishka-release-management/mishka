/** Changes to the service repos, made as the test user. */
import { expect } from 'vitest';
import { split } from '../src/github.js';
import {
  changeThroughPull,
  commitFile,
  createBranch,
  mergePull,
  pushCommit,
  tagSha,
} from '../src/repo.js';
import { serviceRepo, SERVICES, type Service } from '../src/settings.js';
import { issueState, manifestOf } from '../src/release.js';
import { waitFor } from '../src/wait.js';
import { releaseNumber } from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

const repoOf = (world: E2EWorld, service: Service) =>
  serviceRepo(world.suite.settings.org, service);

// Used as a setup step and as an action: either way, it marks the start of the action.
step('When', 'a commit is pushed to {service} develop', async (world, service: Service) => {
  await world.act();
  await pushCommit(world.suite.clients.user, repoOf(world, service), 'develop');
});

step(
  'When',
  'a branch {string} with a new commit is pushed to {service}',
  async (world, branch: string, service: Service) => {
    await world.act();
    const { user } = world.suite.clients;
    await createBranch(user, repoOf(world, service), branch, 'develop');
    await pushCommit(user, repoOf(world, service), branch);
  },
);

step(
  'When',
  'the CI run for the {string} branch of {service} finishes',
  async (world, branch: string, service: Service) => {
    await world.act();
    const { user } = world.suite.clients;
    await waitFor(
      async () => {
        const { data } = await user.rest.actions.listWorkflowRunsForRepo({
          ...split(repoOf(world, service)),
          branch,
          per_page: 10,
        });
        return data.workflow_runs.filter((run) => run.path.endsWith('ci.yml'));
      },
      (runs) => runs.length > 0 && runs.every((run) => run.status === 'completed'),
      {
        what: `CI on ${service}'s ${branch} branch to finish`,
        timeoutMs: world.suite.settings.deployWaitMs,
        intervalMs: 5000,
      },
    );
  },
);

step('When', 'a pull request is merged into {service} develop', async (world, service: Service) => {
  await world.act();
  const pull = await changeThroughPull(
    world.suite.clients.user,
    repoOf(world, service),
    'develop',
    'e2e: a change merged mid-release',
  );
  world.suite.notes.mergedPull = pull.number;
});

step(
  'When',
  'a change is merged into {service} main through a pull request',
  async (world, service: Service) => {
    await world.act();
    await changeThroughPull(
      world.suite.clients.user,
      repoOf(world, service),
      'main',
      'e2e: a fix straight to main',
    );
  },
);

for (const [from, into] of [
  ['main', 'develop'],
  ['develop', 'main'],
] as const) {
  step(
    'When',
    `${from} is merged into ${into} in {service} through a pull request`,
    async (world, service: Service) => {
      await world.act();
      await mergePull(
        world.suite.clients.user,
        repoOf(world, service),
        from,
        into,
        `e2e: merge ${from} into ${into}`,
      );
    },
  );
}

step(
  'When',
  "a key is deleted from {service}'s .env.example on develop",
  async (world, service: Service) => {
    await world.act();
    let removed: string | undefined;
    await commitFile(
      world.suite.clients.user,
      repoOf(world, service),
      'develop',
      '.env.example',
      (text) => {
        const lines = text.split('\n');
        // The first key that the sandbox seeded before the release's new one.
        const index = lines.findIndex(
          (line) => /^[A-Z][A-Z0-9_]*=/.test(line) && !line.startsWith('FEATURE_CHECKOUT_V2'),
        );
        if (index === -1) throw new Error(`${service}'s .env.example has no key to delete`);
        removed = lines[index]!.split('=')[0];
        lines.splice(index, 1);
        return lines.join('\n');
      },
    );
    world.suite.notes.removedKey = removed;
  },
);

step(
  'Then',
  'each changed service is tagged {word} on its manifest SHA',
  async (world, tag: string) => {
    const { user } = world.suite.clients;
    const { metaRepo } = world.suite.scope;
    const number = releaseNumber(world);
    const manifest = manifestOf((await issueState(user, metaRepo, number)).body, metaRepo, number);
    if (!manifest) throw new Error('The release issue has no manifest');
    for (const [name, repo] of Object.entries(manifest.repos)) {
      if (repo.status === 'unchanged') continue;
      expect(await tagSha(user, repoOf(world, name as Service), tag), name).toBe(repo.sha);
    }
  },
);

step('Then', 'no service is tagged {word}', async (world, tag: string) => {
  for (const service of SERVICES) {
    expect(await tagSha(world.suite.clients.user, repoOf(world, service), tag), service).toBeNull();
  }
});

step('Then', 'no rel\\/* tag is left in any service', async (world) => {
  const { user } = world.suite.clients;
  for (const service of SERVICES) {
    const { data } = await user.rest.git.listMatchingRefs({
      ...split(repoOf(world, service)),
      ref: 'tags/rel/',
    });
    expect(
      data.map((ref) => ref.ref),
      service,
    ).toEqual([]);
  }
});
