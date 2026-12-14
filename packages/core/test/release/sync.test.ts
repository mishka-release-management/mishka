import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  readSection,
  reviseManifest,
  ReleaseUsageError,
  syncDeploys,
  writeManifest,
  type AuditEvent,
} from '../../src/index.js';
import { META, SHAS, type FakeRun } from '../helpers/fake-github.js';
import { CENTRAL, openedRelease, type Opened } from '../helpers/releases.js';

const LATER = '2026-12-13T15:00:00.000Z';
const OTHER = `abc999${'0'.repeat(34)}`;
/** Both repos have a deploy workflow. */
const DEPLOYING = CENTRAL.replace(
  'source: develop, target: main }\ndeploy_order',
  'source: develop, target: main, deploy: { workflow: deploy.yml } }\ndeploy_order',
);

const run = (id: number, over: Partial<FakeRun> = {}): FakeRun => ({
  repo: 'api',
  id,
  sha: SHAS['api']!,
  environment: 'uat',
  updatedAt: `2026-12-13T13:${String(id % 60).padStart(2, '0')}:00Z`,
  ...over,
});

async function opened(...runs: FakeRun[]) {
  const release = await openedRelease(DEPLOYING);
  release.github.runs.push(...runs);
  return release;
}

const sync = async ({ client, config, release }: Opened) =>
  syncDeploys(client, config, await release(), { at: LATER, actor: 'octocat' });

const deployEvents = ({ events }: Opened) =>
  events().filter((event) => event.type.startsWith('deploy.'));

/** The line of the uat Deploy checklist for a repo. */
const item = ({ deploy }: Opened, repo: string) =>
  readSection(deploy.body, 'deploy:uat')!
    .split('\n')
    .find((line) => line.includes(`[${repo}](`))!;

const tickByHand = ({ github }: Opened, repo: string) =>
  github.edit(3, 'ada', (body) =>
    body.replace(`- [ ] <!-- mishka:item deploy:uat:${repo}`, (line) => line.replace('[ ]', '[x]')),
  );

describe('Deploy sync', () => {
  it('Successful deploy recorded', async () => {
    const release = await opened(run(1));

    const synced = await sync(release);

    expect(deployEvents(release)).toEqual([
      {
        v: 1,
        type: 'deploy.run',
        repo: 'api',
        environment: 'uat',
        run_id: 1,
        run_url: 'https://github.com/acme/api/actions/runs/1',
        sha: SHAS['api'],
        conclusion: 'success',
        at: LATER,
        actor: 'octocat',
      },
    ]);
    expect(item(release, 'api')).toMatch(/^- \[x\] /);
    expect(item(release, 'worker')).toMatch(/^- \[ \] /);
    expect(synced).toMatchObject({ warnings: [], runs: [{ runId: 1, mismatch: false }] });
  });

  it('Wrong SHA deployed', async () => {
    const release = await opened(run(1, { sha: OTHER }));

    await sync(release);

    expect(deployEvents(release)).toMatchObject([
      {
        type: 'deploy.mismatch',
        repo: 'api',
        environment: 'uat',
        deployed_sha: OTHER,
        manifest_sha: SHAS['api'],
      },
      { type: 'deploy.run', run_id: 1, sha: OTHER },
    ]);
    expect(item(release, 'api')).toMatch(/^- \[ \] /);
    expect(item(release, 'api')).toContain('**Warning:** Deployed `abc9990`, not the manifest SHA');
  });

  it('Failed deploy', async () => {
    const release = await opened(
      run(1, { repo: 'worker', sha: SHAS['worker']!, conclusion: 'failure' }),
    );

    await sync(release);

    expect(deployEvents(release)).toMatchObject([
      {
        type: 'deploy.run',
        repo: 'worker',
        conclusion: 'failure',
        run_url: 'https://github.com/acme/worker/actions/runs/1',
      },
    ]);
    expect(item(release, 'worker')).toMatch(/^- \[ \] /);
    expect(item(release, 'worker')).not.toContain('Warning');
  });

  it('Sync twice', async () => {
    const release = await opened(run(1), run(2, { repo: 'worker', sha: OTHER }));
    await sync(release);
    release.github.writes.length = 0;

    const synced = await sync(release);

    expect(release.github.writes).toEqual([]);
    expect(synced).toMatchObject({ runs: [], events: [] });
  });

  it('leaves a tick a person made when the deploy failed', async () => {
    const release = await opened(run(1, { conclusion: 'failure' }));
    tickByHand(release, 'api');

    await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[x\] /);
  });

  it('leaves unticked a box a person unticked after Mishka ticked it', async () => {
    const release = await opened(run(1));
    await sync(release);
    release.github.edit(3, 'ada', (body) => body.replace('- [x]', '- [ ]'));
    release.github.writes.length = 0;

    await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[ \] /);
    expect(release.github.writes).toEqual([]);
  });

  it('keeps a mismatch warning after a failed run of the manifest SHA', async () => {
    const release = await opened(run(1, { sha: OTHER }));
    await sync(release);
    release.github.runs.push(run(2, { conclusion: 'failure' }));

    await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[ \] .*Deployed `abc9990`, not the manifest SHA$/);

    release.github.runs.push(run(3));
    await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[x\] /);
    expect(item(release, 'api')).not.toContain('Warning');
  });

  it('records a re-run that concluded differently, and ticks', async () => {
    const release = await opened(run(1, { conclusion: 'failure' }));
    await sync(release);
    release.github.runs[0]!.conclusion = 'success';

    await sync(release);

    expect(deployEvents(release)).toMatchObject([
      { run_id: 1, conclusion: 'failure' },
      { run_id: 1, conclusion: 'success' },
    ]);
    expect(item(release, 'api')).toMatch(/^- \[x\] /);
  });

  it('posts one mismatch for a SHA deployed twice to one environment', async () => {
    const release = await opened(run(1, { sha: OTHER }), run(2, { sha: OTHER }));

    await sync(release);

    expect(deployEvents(release).map(({ type }) => type)).toEqual([
      'deploy.mismatch',
      'deploy.run',
      'deploy.run',
    ]);
  });

  it('keeps the tick and drops the warning once the manifest SHA is deployed again', async () => {
    const release = await opened(run(1), run(2, { sha: OTHER }));
    await sync(release);
    expect(item(release, 'api')).toMatch(/^- \[x\] .*Warning/);
    release.github.runs.push(run(3));

    await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[x\] /);
    expect(item(release, 'api')).not.toContain('Warning');
  });

  it('takes the latest run by when it finished, not by when it was recorded', async () => {
    const slow = run(1, { sha: OTHER, status: 'in_progress', conclusion: null });
    const release = await opened(slow, run(2));
    await sync(release);
    Object.assign(slow, {
      status: 'completed',
      conclusion: 'success',
      updatedAt: '2026-12-13T13:01:00Z',
    });

    await sync(release);

    expect(item(release, 'api')).not.toContain('Warning');
  });

  it('finishes a sync that stopped between a mismatch and its run', async () => {
    const release = await opened(run(1, { sha: OTHER }));
    release.github.failures.when = (_method, _path, body) =>
      (body as { body?: string }).body?.includes('"type":"deploy.run"') ?? false;
    await expect(sync(release)).rejects.toMatchObject({ exitCode: 2 });
    release.github.failures.when = undefined;

    await sync(release);

    expect(deployEvents(release).map(({ type }) => type)).toEqual([
      'deploy.mismatch',
      'deploy.run',
    ]);
    expect(item(release, 'api')).toContain('Warning');
  });

  it('records on the next sync a run ticked by one that stopped before recording it', async () => {
    const release = await opened(run(1));
    release.github.failures.when = (_method, _path, body) =>
      (body as { body?: string }).body?.includes('"type":"deploy.run"') ?? false;
    await expect(sync(release)).rejects.toThrow('were not recorded');
    expect(item(release, 'api')).toMatch(/^- \[x\] /);
    expect(deployEvents(release)).toEqual([]);
    release.github.failures.when = undefined;

    await sync(release);

    expect(deployEvents(release)).toMatchObject([{ type: 'deploy.run', run_id: 1 }]);
    expect(item(release, 'api')).toMatch(/^- \[x\] /);
  });

  it('finishes a sync whose checklist write failed', async () => {
    const release = await opened(run(1));
    release.github.failures.when = (method) => method === 'PATCH';
    await expect(sync(release)).rejects.toMatchObject({ exitCode: 2 });
    release.github.failures.when = undefined;

    await sync(release);

    expect(deployEvents(release)).toHaveLength(1);
    expect(item(release, 'api')).toMatch(/^- \[x\] /);
  });

  it('skips a run that has not completed, or began before the release opened', async () => {
    const release = await opened(
      run(1, { status: 'in_progress', conclusion: null }),
      run(2, { createdAt: '2026-12-13T11:59:00Z' }),
    );

    const synced = await sync(release);

    expect(synced).toMatchObject({ runs: [], warnings: [] });
    expect(deployEvents(release)).toEqual([]);
  });

  it('warns about runs it cannot record', async () => {
    const release = await opened(
      run(1, { environment: null }),
      run(2, { environment: 'prod' }),
      run(3, { environment: 'github-pages' }),
    );

    const { warnings } = await sync(release);

    expect(warnings).toEqual([
      expect.stringContaining('api: run 1 has no deployment environment; set `environment:`'),
      expect.stringContaining('run 2 deployed to "prod", which the release has not reached'),
      expect.stringContaining('run 3 deployed to "github-pages", which mishka.yml does not list'),
    ]);
    expect(deployEvents(release)).toEqual([]);
  });

  it('matches an environment name whatever its case', async () => {
    const release = await opened(run(1, { environment: 'UAT' }));

    await sync(release);

    expect(deployEvents(release)).toMatchObject([{ environment: 'uat' }]);
  });

  it('does not believe a deploy.run posted by someone who is not an owner', async () => {
    const release = await opened(run(1, { conclusion: 'failure' }));
    const forged: AuditEvent = {
      v: 1,
      type: 'deploy.run',
      repo: 'api',
      environment: 'uat',
      run_id: 9,
      run_url: 'https://github.com/acme/api/actions/runs/9',
      sha: SHAS['api']!,
      conclusion: 'success',
      at: LATER,
    };
    release.comment(forged, 'mallory');

    const synced = await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[ \] /);
    expect(synced.ignored).toMatchObject([{ author: 'mallory' }]);
  });

  it('writes nothing without a release.opened event', async () => {
    const release = await opened(run(1));
    release.parent.comments.splice(0, 1);
    release.github.writes.length = 0;

    await expect(sync(release)).rejects.toThrow('mishka open 1.4.0 --resume');
    expect(release.github.writes).toEqual([]);
  });

  it('writes nothing when the manifest changed while the runs were read', async () => {
    const release = await opened(run(1));
    const read = await release.release();
    release.github.edit(1, 'octocat', (body) =>
      writeManifest(body, { ...read.manifest, rev: 2 }, { repo: META, number: 1 }),
    );
    release.github.writes.length = 0;

    await expect(
      syncDeploys(release.client, release.config, read, { at: LATER, actor: 'octocat' }),
    ).rejects.toThrow(ReleaseUsageError);
    expect(release.github.writes).toEqual([]);
  });

  it('unticks and warns once a manifest revision replaces the deployed SHA', async () => {
    const release = await opened(run(1));
    await sync(release);
    release.github.heads['api'] = 'e'.repeat(40);
    await reviseManifest(release.client, release.config, await release.release(), { at: LATER });

    const synced = await sync(release);

    expect(item(release, 'api')).toMatch(/^- \[ \] .*Deployed `aaaaaaa`, not the manifest SHA$/);
    expect(synced.events).toMatchObject([{ type: 'checklist.changed', section: 'deploy:uat' }]);
    expect(release.eventsOfType('checklist.changed')).toHaveLength(1);
    expect(release.eventsOfType('deploy.mismatch')).toEqual([]);
  });
});

describe('an unattended sync that may be stopped', () => {
  it('records without an actor', async () => {
    const release = await opened(run(1, { sha: OTHER }));

    await syncDeploys(release.client, release.config, await release.release(), { at: LATER });

    const events = deployEvents(release);
    expect(events).toHaveLength(2);
    for (const event of events) expect(event).not.toHaveProperty('actor');
  });

  /** Aborts when the request that `when` picks is sent. */
  async function abortedAt(when: (method: string, path: string) => boolean) {
    const release = await opened(run(1), run(2, { sha: OTHER }));
    const stop = new AbortController();
    const client = await createGitHubClient({
      auth: { token: async () => 'ghs_REDACTED' },
      throttle: false,
      fetch: (input, init) => {
        if (when(init?.method ?? 'GET', new URL(String(input)).pathname)) stop.abort();
        return release.github.fetch(input, init);
      },
    });
    const synced = syncDeploys(client, release.config, await release.release(), {
      at: LATER,
      signal: stop.signal,
    });
    await expect(synced).rejects.toMatchObject({ name: 'AbortError' });
    return release;
  }

  it('writes nothing once aborted', async () => {
    // The first read of the sub-issue, ahead of the checklist write.
    const release = await abortedAt((_, path) => path.endsWith('/issues/3'));

    expect(release.github.writes).toEqual([]);
  });

  it('posts no more events once aborted', async () => {
    const release = await abortedAt((method) => method === 'POST');

    expect(release.github.writes).toEqual([
      `PATCH /repos/${META}/issues/3`,
      `POST /repos/${META}/issues/1/comments`,
    ]);
  });
});
