import { describe, expect, it } from 'vitest';
import {
  CloseFailedError,
  closeRelease,
  DeployInProgressError,
  DeployNotVerifiedError,
  GatesOpenError,
  parseManifest,
  promoteRelease,
  readItems,
  readSection,
  releaseTagName,
  ReleaseUsageError,
  reviseManifest,
  TagConflictError,
  waiveGate,
  writeManifest,
  type CloseOptions,
} from '../../src/index.js';
import { META, SHAS, type FakeRun } from '../helpers/fake-github.js';
import { NOW, openedRelease, type Opened } from '../helpers/releases.js';

const LATER = '2026-12-13T15:00:00.000Z';
const OTHER = `abc999${'0'.repeat(34)}`;
const TAG = 'rel/1.4.0';

const CONFIG = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
  - name: prod
    gates:
      - type: signoff
        approvers: ['@blaise']
      - type: command
        id: cr-approved
        run: check_cr.sh
        label: CR approved
repos:
  - { name: api, repo: acme/api, source: develop, target: main, deploy: { workflow: deploy.yml } }
  - { name: worker, repo: acme/worker, source: develop, target: main, deploy: { workflow: deploy.yml } }
deploy_order: [api, worker]
`;

type Run = NonNullable<CloseOptions['runHook']>;

const answers =
  (status: 'pass' | 'fail', ran: unknown[] = []): Run =>
  async (hook, input) => {
    ran.push(input);
    return { status, summary: 'CR-1 approved', label: hook.label, durationMs: 1 };
  };

const deployed = (repo: string, id: number, over: Partial<FakeRun> = {}): FakeRun => ({
  repo,
  id,
  sha: SHAS[repo]!,
  environment: 'prod',
  updatedAt: `2026-12-13T13:${String(id % 60).padStart(2, '0')}:00Z`,
  ...over,
});

/** A release promoted to prod, with prod signed off and both repos deployed there. */
async function ready(central = CONFIG) {
  const opened = await openedRelease(central);
  await promoteRelease(opened.client, opened.config, await opened.release(), {
    to: 'prod',
    at: NOW,
    actor: 'octocat',
    runHook: answers('pass'),
  });
  opened.tick('prod');
  opened.github.runs.push(deployed('api', 1), deployed('worker', 2));
  opened.github.writes.length = 0;
  return opened;
}

const close = async ({ client, config, release }: Opened, options: Partial<CloseOptions> = {}) =>
  closeRelease(client, config, await release(), {
    at: LATER,
    actor: 'octocat',
    runHook: answers('pass'),
    ...options,
  });

const types = ({ events }: Opened) => events().map(({ type }) => type);
const closedIssues = ({ github }: Opened) => github.issues.map(({ closed }) => closed);
const COMPLETED = ['completed', 'completed', 'completed', 'completed'];
/** Nothing ends the release: no tag, no release event, every issue open. */
function expectNotEnded(opened: Opened) {
  expect(opened.github.tags).toEqual({});
  expect(types(opened)).not.toContain('release.closed');
  expect(types(opened)).not.toContain('tag.created');
  expect(closedIssues(opened)).toEqual([undefined, undefined, undefined, undefined]);
}
/** What a refused close may have written: the deploy sync. */
const SYNCED = ['deploy.run', 'deploy.mismatch', 'checklist.changed'];
const newSince = (opened: Opened, count: number) => types(opened).slice(count);

/** How many of each thing the record holds that must be there once. */
function once(opened: Opened) {
  expect(opened.eventsOfType('release.closed')).toHaveLength(1);
  expect(opened.eventsOfType('tag.created')).toHaveLength(2);
  expect(opened.eventsOfType('deploy.run')).toHaveLength(2);
  expect(opened.eventsOfType('gate.passed')).toHaveLength(2);
  expect(opened.github.issues).toHaveLength(4);
}

type Matches = (method: string, path: string, body: unknown) => boolean;

describe('closeRelease', () => {
  it('Close a completed release', async () => {
    const opened = await ready();
    opened.github.mainOnly['api'] = [{ sha: OTHER, files: ['src/hotfix.ts'] }];

    const closed = await close(opened);

    expect(opened.github.tags).toEqual({
      api: { [TAG]: SHAS['api'] },
      worker: { [TAG]: SHAS['worker'] },
    });
    expect(closed.backmerge).toMatchObject([{ repo: 'api', commits: [OTHER] }]);
    expect(readItems(readSection(opened.parent.body, 'release:backmerge')!).size).toBe(1);
    expect(opened.eventsOfType('release.closed')).toEqual([
      {
        v: 1,
        type: 'release.closed',
        version: '1.4.0',
        tags: [
          { repo: 'api', tag: TAG, sha: SHAS['api'] },
          { repo: 'worker', tag: TAG, sha: SHAS['worker'] },
        ],
        at: LATER,
        actor: 'octocat',
      },
    ]);
    // The summary is the last word on the release.
    expect(types(opened).at(-1)).toBe('release.closed');
    expect(closedIssues(opened)).toEqual(COMPLETED);
    expect(closed.operations).toEqual([
      { name: 'record-gates', status: 'done' },
      { name: 'tag', status: 'done' },
      { name: 'backmerge', status: 'done' },
      { name: 'post-closed', status: 'done' },
      { name: 'close-sub-issues', status: 'done' },
      { name: 'close-release', status: 'done' },
    ]);
  });

  it('closes the release issue after everything else', async () => {
    const opened = await ready();

    await close(opened);

    expect(opened.github.writes.at(-1)).toBe('PATCH /repos/acme/demo-meta/issues/1');
  });

  it('Close with an open gate', async () => {
    const opened = await openedRelease(CONFIG);
    await promoteRelease(opened.client, opened.config, await opened.release(), {
      to: 'prod',
      at: NOW,
      actor: 'octocat',
    });
    opened.github.runs.push(deployed('api', 1), deployed('worker', 2));
    const before = types(opened).length;

    const failed = close(opened);

    await expect(failed).rejects.toThrow(GatesOpenError);
    await expect(failed).rejects.toThrow(
      'Cannot close the release: 1 gate is open in prod.\n  ✗ signoff  signoff  owners: @blaise',
    );
    expect(newSince(opened, before).every((type) => SYNCED.includes(type))).toBe(true);
    expectNotEnded(opened);
  });

  it('refuses when a command gate fails', async () => {
    const opened = await ready();

    const failed = close(opened, { runHook: answers('fail') });

    await expect(failed).rejects.toThrow('✗ cr-approved');
    expectNotEnded(opened);
  });

  it('accepts a waived gate', async () => {
    const opened = await ready();
    await waiveGate(opened.client, opened.config, await opened.release(), {
      gate: 'cr-approved',
      reason: 'approved by phone',
      at: NOW,
      actor: 'octocat',
    });

    const closed = await close(opened, { runHook: answers('fail') });

    expect(closed.gates).toMatchObject([{ status: 'passed' }, { status: 'waived' }]);
  });

  it('Close with a deploy mismatch', async () => {
    const opened = await ready();
    opened.github.runs.push(deployed('worker', 3, { sha: OTHER }));
    const before = types(opened).length;

    const failed = close(opened);

    await expect(failed).rejects.toThrow(DeployNotVerifiedError);
    await expect(failed).rejects.toThrow(`✗ worker  deployed ${OTHER}  manifest ${SHAS['worker']}`);
    await expect(failed).rejects.not.toThrow('✗ api');
    // The refused close has recorded the runs, and nothing else.
    expect(newSince(opened, before)).toEqual([
      'deploy.run',
      'deploy.run',
      'deploy.mismatch',
      'deploy.run',
    ]);
    expect(opened.github.writes.filter((write) => write.startsWith('PATCH'))).toEqual([
      'PATCH /repos/acme/demo-meta/issues/3',
    ]);
    expectNotEnded(opened);
  });

  it('refuses when the last deploy of the manifest SHA failed', async () => {
    const opened = await ready();
    opened.github.runs.push(deployed('api', 3, { conclusion: 'failure' }));

    await expect(close(opened)).rejects.toThrow(
      `✗ api  last deploy, of ${SHAS['api']}, concluded failure`,
    );
    expectNotEnded(opened);
  });

  it('judges by the run that finished last, not the one recorded last', async () => {
    const opened = await ready();
    // Run 3 deployed another SHA, and run 4 the manifest's after it.
    opened.github.runs.push(deployed('api', 3, { sha: OTHER }), deployed('api', 4));

    await close(opened);

    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it('judges by an older run that was run again, which puts its SHA back', async () => {
    const opened = await ready();
    opened.github.runs.push(deployed('api', 3, { sha: OTHER }), deployed('api', 4));
    await expect(close(opened, { runHook: answers('fail') })).rejects.toThrow(GatesOpenError);
    // Run 3 is run again and ends the same way, so no new event records it.
    opened.github.runs.find(({ id }) => id === 3)!.updatedAt = '2026-12-13T14:00:00Z';

    await expect(close(opened)).rejects.toThrow(`✗ api  deployed ${OTHER}`);
    expectNotEnded(opened);
  });

  it('refuses a changed repo with no deploy recorded', async () => {
    const opened = await ready();
    opened.github.runs.splice(1, 1, deployed('worker', 2, { environment: null }));

    const failed = close(opened);

    await expect(failed).rejects.toThrow('✗ worker  no successful prod deploy recorded');
    await expect(failed).rejects.toThrow('Warning: worker: run 2 has no deployment environment');
    expectNotEnded(opened);
  });

  /** `worker` has no deploy workflow. */
  const BY_HAND = CONFIG.replace(
    'main, deploy: { workflow: deploy.yml } }\ndeploy',
    'main }\ndeploy',
  );
  /** Ticks `worker`'s prod Deploy item in the browser. */
  const tickDeploy = ({ github }: Opened, by: string) =>
    github.edit(3, by, (body) =>
      body.replace('- [ ] <!-- mishka:item deploy:prod:worker', (line) =>
        line.replace('[ ]', '[x]'),
      ),
    );
  const TICK_IT = '✗ worker  tick the prod deploy item for worker once it is deployed';

  it('Close a repo with no deploy workflow', async () => {
    const opened = await ready(BY_HAND);
    await expect(close(opened)).rejects.toThrow(DeployNotVerifiedError);
    await expect(close(opened)).rejects.toThrow(TICK_IT);
    expectNotEnded(opened);
    tickDeploy(opened, 'octocat');

    await close(opened);

    expect(opened.github.tags['worker']).toEqual({ [TAG]: SHAS['worker'] });
    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it('does not count a deploy tick by someone who is not a release owner', async () => {
    const opened = await ready(BY_HAND);
    tickDeploy(opened, 'mallory');

    await expect(close(opened)).rejects.toThrow(
      `${TICK_IT} (ticked by mallory, who is not a release owner; only an owner's tick counts)`,
    );
    expectNotEnded(opened);
  });

  it('does not count a deploy tick made for an earlier SHA', async () => {
    const opened = await ready(BY_HAND);
    tickDeploy(opened, 'octocat');
    opened.github.heads['worker'] = OTHER;
    await reviseManifest(opened.client, opened.config, await opened.release(), { at: LATER });
    await waiveGate(opened.client, opened.config, await opened.release(), {
      gate: 'signoff',
      reason: 'signed off again by phone',
      at: LATER,
      actor: 'octocat',
    });

    await expect(close(opened)).rejects.toThrow(TICK_IT);
    expectNotEnded(opened);
  });

  it.each([
    ['in prod', 'prod'],
    ['with no environment yet', null],
  ])('Close while a deploy is running %s', async (_, environment) => {
    const opened = await ready();
    opened.github.runs.push(
      deployed('api', 3, { environment, status: 'in_progress', conclusion: null }),
    );

    const failed = close(opened);

    await expect(failed).rejects.toThrow(DeployInProgressError);
    await expect(failed).rejects.toThrow(
      'api has a deploy in progress (https://github.com/acme/api/actions/runs/3); ' +
        'run close when it finishes',
    );
    expectNotEnded(opened);
  });

  it('closes while another environment is being deployed', async () => {
    const opened = await ready();
    opened.github.runs.push(
      deployed('api', 3, { environment: 'uat', status: 'queued', conclusion: null }),
    );

    await close(opened);

    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it('Manifest revised before tagging', async () => {
    const opened = await ready();
    let posted = 0;
    opened.github.failures.when = (method, path, body) => {
      // With the gates' last record, another run writes the next revision.
      if (posting('gate.passed')(method, path, body) && ++posted === 2) {
        opened.github.edit(1, 'ada', (text) => {
          const ref = { repo: META, number: 1 };
          return writeManifest(text, { ...parseManifest(text, ref)!, rev: 2 }, ref);
        });
      }
      return false;
    };

    const failed = close(opened);

    await expect(failed).rejects.toMatchObject({ operation: 'tag', exitCode: undefined });
    await expect(failed).rejects.toThrow('manifest rev 2); run it again');
    expect(posted).toBe(2);
    expectNotEnded(opened);
  });

  it('Close before the last environment', async () => {
    const opened = await openedRelease(CONFIG);

    const failed = close(opened);

    await expect(failed).rejects.toThrow(ReleaseUsageError);
    await expect(failed).rejects.toThrow('Release 1.4.0 is in uat; promote to prod first.');
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses someone who is not a release owner, writing nothing', async () => {
    const opened = await ready();

    await expect(close(opened, { actor: 'mallory' })).rejects.toThrow('not a release owner');
    expect(opened.github.writes).toEqual([]);
  });

  it('tags nothing when one repo already has the tag on another commit', async () => {
    const opened = await ready();
    // The second repo, so that the first would have been tagged by then.
    opened.github.tags['worker'] = { [TAG]: OTHER };

    const failed = close(opened);

    await expect(failed).rejects.toThrow(TagConflictError);
    await expect(failed).rejects.toThrow('Nothing was tagged');
    expect(opened.github.tags).toEqual({ worker: { [TAG]: OTHER } });
    expect(types(opened)).not.toContain('release.closed');
    expect(releaseTagName(opened.config, '1.4.0')).toBe(TAG);
  });

  it('tags nothing when the manifest is revised while close is running', async () => {
    const opened = await ready();
    const revising: Run = async (hook) => {
      opened.github.heads['api'] = OTHER;
      await reviseManifest(opened.client, opened.config, await opened.release(), { at: LATER });
      return { status: 'pass', summary: 'ok', label: hook.label, durationMs: 1 };
    };

    const failed = close(opened, { runHook: revising });

    await expect(failed).rejects.toThrow('changed while the command was running');
    expectNotEnded(opened);
  });

  it('records nothing as closed when the manifest is revised after tagging', async () => {
    const opened = await ready();
    let revised = false;
    opened.github.failures.when = (method, path) => {
      // As the last tag is made, another run rewrites the manifest.
      if (method === 'POST' && path === '/repos/acme/worker/git/refs' && !revised) {
        revised = true;
        opened.github.edit(1, 'ada', (body) => body.replaceAll(SHAS['api']!, OTHER));
      }
      return false;
    };

    const failed = close(opened);

    await expect(failed).rejects.toThrow(CloseFailedError);
    await expect(failed).rejects.toMatchObject({ operation: 'post-closed' });
    expect(types(opened)).not.toContain('release.closed');
    expect(closedIssues(opened)).toEqual([undefined, undefined, undefined, undefined]);
  });

  /** Fails the first write that matches. */
  function failOnce(opened: Opened, matches: Matches) {
    let failed = false;
    opened.github.failures.when = (method, path, body) => {
      if (failed || !matches(method, path, body)) return false;
      failed = true;
      return true;
    };
  }
  const posting = (type: string) => (method: string, path: string, body: unknown) =>
    method === 'POST' &&
    path.endsWith('/comments') &&
    (body as { body: string }).body.includes(`"type":"${type}"`);
  const closing = (number: number) => (method: string, path: string, body: unknown) =>
    method === 'PATCH' &&
    path === `/repos/acme/demo-meta/issues/${number}` &&
    (body as { state?: string }).state === 'closed';

  it('Close resumes', async () => {
    const opened = await ready();
    failOnce(opened, posting('release.closed'));
    await expect(close(opened)).rejects.toMatchObject({ operation: 'post-closed', exitCode: 2 });
    expect(Object.keys(opened.github.tags)).toEqual(['api', 'worker']);
    const tags = opened.github.writes.filter((write) => write.endsWith('/git/refs')).length;

    const closed = await close(opened);

    expect(opened.github.writes.filter((write) => write.endsWith('/git/refs'))).toHaveLength(tags);
    expect(closed.operations.map(({ status }) => status)).toEqual([
      'skipped',
      'skipped',
      'skipped',
      'done',
      'done',
      'done',
    ]);
    once(opened);
    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it.each([
    ['the tag.created events', 'tag', posting('tag.created')],
    ['closing a sub-issue', 'close-sub-issues', closing(3)],
    ['closing the release issue', 'close-release', closing(1)],
  ])('resumes after failing at %s', async (_, operation, matches) => {
    const opened = await ready();
    failOnce(opened, matches);
    await expect(close(opened)).rejects.toMatchObject({ operation });

    await close(opened);

    once(opened);
    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it('only closes the issues once release.closed is recorded', async () => {
    const opened = await ready();
    failOnce(opened, closing(3));
    await expect(close(opened)).rejects.toThrow(CloseFailedError);
    // Neither of these can change what was recorded.
    opened.github.runs.push(deployed('api', 9, { sha: OTHER }));
    opened.github.edit(1, 'ada', (body) => body.replace('- [x] ', '- [ ] '));
    opened.github.writes.length = 0;

    const closed = await close(opened, { runHook: answers('fail') });

    expect(closed.tags).toHaveLength(2);
    expect(opened.github.writes.every((write) => write.startsWith('PATCH'))).toBe(true);
    expect(closedIssues(opened)).toEqual(COMPLETED);
  });

  it('closes a release with no changed repo without tags', async () => {
    const opened = await openedRelease(CONFIG, { unchanged: ['api', 'worker'] });
    await promoteRelease(opened.client, opened.config, await opened.release(), {
      to: 'prod',
      at: NOW,
      actor: 'octocat',
    });
    opened.tick('prod');

    const closed = await close(opened);

    expect(closed.tags).toEqual([]);
    expect(opened.github.tags).toEqual({});
    expect(opened.eventsOfType('release.closed')).toMatchObject([{ tags: [] }]);
  });

  it('runs a command gate once, and not again when it resumes', async () => {
    const opened = await ready();
    const ran: unknown[] = [];
    failOnce(opened, posting('release.closed'));
    await expect(close(opened, { runHook: answers('pass', ran) })).rejects.toThrow();
    await close(opened, { runHook: answers('pass', ran) });

    // Once per changed repo.
    expect(ran).toHaveLength(2);
  });
});
