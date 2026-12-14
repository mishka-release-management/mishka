import { describe, expect, it } from 'vitest';
import {
  GatesOpenError,
  parseManifest,
  promoteRelease,
  readItems,
  readSection,
  ReleaseUsageError,
  UnpostedEventsError,
  waiveGate,
  type PromoteOptions,
} from '../../src/index.js';
import { META, SHAS } from '../helpers/fake-github.js';
import { CENTRAL, NOW, openedRelease, type Opened } from '../helpers/releases.js';

type Run = NonNullable<PromoteOptions['runHook']>;

const answers =
  (status: 'pass' | 'fail' | 'manual', summary = 'CR-1 approved', seen: unknown[] = []): Run =>
  async (hook, input) => {
    seen.push(input);
    return { status, summary, label: hook.label, durationMs: 1 };
  };

const promote = async (
  { client, config, release }: Opened,
  to: string,
  options: Partial<PromoteOptions> = {},
) =>
  promoteRelease(client, config, await release(), {
    to,
    at: NOW,
    actor: 'octocat',
    runHook: answers('pass'),
    ...options,
  });

const env = ({ parent }: Opened) => parseManifest(parent.body, { repo: META, number: 1 })!.env;
const section = (body: string, id: string) => readSection(body, id)!;

describe('promoteRelease', () => {
  it('Promote after gates pass', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    expect(section(opened.deploy.body, 'deploy:staging')).toContain(
      '_Unlocks when the uat gates pass._',
    );
    const seen: unknown[] = [];

    const promoted = await promote(opened, 'staging', {
      runHook: answers('pass', 'CR-1 approved', seen),
    });

    expect(promoted).toMatchObject({ from: 'uat', to: 'staging', deploy: { number: 3 } });
    expect(env(opened)).toBe('staging');
    expect(opened.eventsOfType('gate.passed')).toMatchObject([
      { gate: 'signoff', environment: 'uat', actor: 'blaise' },
      { gate: 'cr-approved', environment: 'uat', actor: 'octocat', reason: 'CR-1 approved' },
    ]);
    expect(section(opened.parent.body, 'gates:uat')).toContain('- [x] ');
    expect(section(opened.parent.body, 'gates:uat')).toContain(
      '**CR approved:** passed: CR-1 approved',
    );
    expect(section(opened.parent.body, 'gates:staging')).toContain('- [ ] ');
    expect(section(opened.deploy.body, 'deploy:staging')).toContain(
      '- [ ] <!-- mishka:item deploy:staging:api ',
    );
    expect(section(opened.deploy.body, 'deploy:prod')).toContain(
      '_Unlocks when the staging gates pass._',
    );
    // Once per changed repo, with the manifest's SHA.
    expect(seen).toMatchObject([
      { stage: 'gate', environment: 'uat', repo: { name: 'api' }, head: SHAS['api'] },
      { stage: 'gate', environment: 'uat', repo: { name: 'worker' }, head: SHAS['worker'] },
    ]);
  });

  it('Promote with an open gate', async () => {
    const opened = await openedRelease();

    const failed = promote(opened, 'staging');

    await expect(failed).rejects.toThrow(GatesOpenError);
    await expect(failed).rejects.toThrow('✗ signoff  signoff  owners: @blaise');
    await expect(failed).rejects.not.toThrow('cr-approved');
    expect(opened.github.writes).toEqual([]);
  });

  it('Promote out of order', async () => {
    const opened = await openedRelease();
    opened.tick('uat');

    const failed = promote(opened, 'prod');

    await expect(failed).rejects.toThrow(ReleaseUsageError);
    await expect(failed).rejects.toThrow('the next environment is staging');
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses to promote past the last environment, or to one already reached', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    await promote(opened, 'staging');
    opened.github.writes.length = 0;

    await expect(promote(opened, 'staging')).rejects.toThrow('the next environment is prod');
    expect(opened.github.writes).toEqual([]);

    opened.tick('staging');
    await promote(opened, 'prod');
    await expect(promote(opened, 'prod')).rejects.toThrow('the last environment');
  });

  it('keeps a gate open for a tick by someone who is not an approver', async () => {
    const opened = await openedRelease();
    opened.tick('uat', 'mallory');

    await expect(promote(opened, 'staging')).rejects.toThrow('who is not an approver');
    expect(opened.github.writes).toEqual([]);
  });

  it.each(['fail', 'manual'] as const)('keeps a command gate that says %s open', async (status) => {
    const opened = await openedRelease();
    opened.tick('uat');

    await expect(promote(opened, 'staging', { runHook: answers(status, 'no CR') })).rejects.toThrow(
      'cr-approved  command  owners: CR approved  (api: no CR)',
    );
    expect(opened.github.writes).toEqual([]);
  });

  it('runs no hook for a waived gate, and shows the waiver', async () => {
    const opened = await openedRelease();
    const { client, config } = opened;
    for (const gate of ['signoff', 'cr-approved']) {
      await waiveGate(client, config, await opened.release(), {
        gate,
        reason: 'CAB approved offline',
        at: NOW,
        actor: 'octocat',
      });
    }
    const seen: unknown[] = [];

    await promote(opened, 'staging', { runHook: answers('fail', 'no', seen) });

    expect(seen).toEqual([]);
    expect(opened.eventsOfType('gate.passed')).toEqual([]);
    expect(section(opened.parent.body, 'gates:uat')).toContain('(waived: CAB approved offline)');
    expect(section(opened.parent.body, 'gates:uat')).toContain('waived: CAB approved offline');
  });

  it('shows a waiver made ahead of time in the next environment, keeping its ticks', async () => {
    const opened = await openedRelease();
    await waiveGate(opened.client, opened.config, await opened.release(), {
      gate: 'signoff',
      environment: 'staging',
      reason: 'PO is away',
      at: NOW,
      actor: 'octocat',
    });
    opened.tick('staging');
    opened.tick('uat');

    await promote(opened, 'staging');

    const staging = section(opened.parent.body, 'gates:staging');
    expect(staging).toContain('(waived: PO is away)');
    expect([...readItems(staging).values()]).toMatchObject([{ checked: true }]);
  });

  it('writes nothing when a box is unticked while the hooks run', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    let untick = true;

    const failed = promote(opened, 'staging', {
      runHook: async (hook) => {
        if (untick) opened.github.edit(1, 'blaise', (body) => body.replace('[x]', '[ ]'));
        untick = false;
        return { status: 'pass', summary: 'ok', label: hook.label, durationMs: 1 };
      },
    });

    await expect(failed).rejects.toThrow(GatesOpenError);
    expect(opened.github.writes).toEqual([]);
    expect(env(opened)).toBe('uat');
  });

  it('does not rerun hooks when the body is edited while they run', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    const seen: unknown[] = [];

    await promote(opened, 'staging', {
      runHook: async (hook, input) => {
        if (!seen.length) opened.github.edit(1, 'ada', (body) => `${body}\nA note.\n`);
        seen.push(input);
        return { status: 'pass', summary: 'ok', label: hook.label, durationMs: 1 };
      },
    });

    expect(seen).toHaveLength(2);
    expect(env(opened)).toBe('staging');
    expect(opened.parent.body).toContain('A note.');
  });

  it('moves nothing until the results are recorded, and finishes when run again', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    let comments = 0;
    opened.github.failures.when = (_method, path) => path.endsWith('/comments') && ++comments === 2;

    await expect(promote(opened, 'staging')).rejects.toThrow(UnpostedEventsError);
    expect(env(opened)).toBe('uat');

    opened.github.failures.when = undefined;
    await promote(opened, 'staging');

    expect(env(opened)).toBe('staging');
    expect(opened.eventsOfType('gate.passed').map((e) => 'gate' in e && e.gate)).toEqual([
      'signoff',
      'cr-approved',
    ]);
  });

  it('unlocks the checklist when run again after the Deploy write failed', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    opened.github.failures.when = (method, path) => method === 'PATCH' && path.endsWith('/3');
    await expect(promote(opened, 'staging')).rejects.toThrow('Server Error');
    expect(env(opened)).toBe('staging');
    opened.github.failures.when = undefined;
    opened.github.writes.length = 0;

    await promote(opened, 'staging', { runHook: answers('fail') });

    expect(opened.github.writes).toEqual([`PATCH /repos/${META}/issues/3`]);
    expect(section(opened.deploy.body, 'deploy:staging')).toContain('- [ ] ');
  });

  it.each([
    ['as this version writes it', (body: string) => body],
    // As a release opened before names were escaped holds it.
    ['with its name unescaped', (body: string) => body.replaceAll('pre\\_prod', 'pre_prod')],
  ])('finishes a half-done promote into pre_prod, the checklist %s', async (_name, written) => {
    const opened = await openedRelease(CENTRAL.replaceAll('staging', 'pre_prod'));
    opened.tick('uat');
    opened.github.failures.when = (method, path) => method === 'PATCH' && path.endsWith('/3');
    await expect(promote(opened, 'pre_prod')).rejects.toThrow('Server Error');
    opened.github.failures.when = undefined;
    opened.deploy.body = written(opened.deploy.body);
    opened.github.writes.length = 0;

    await promote(opened, 'pre_prod', { runHook: answers('fail') });

    expect(env(opened)).toBe('pre_prod');
    expect(opened.github.writes).toEqual([`PATCH /repos/${META}/issues/3`]);
    expect(section(opened.deploy.body, 'deploy:pre_prod')).toContain(
      '- [ ] <!-- mishka:item deploy:pre_prod:api ',
    );
    await expect(promote(opened, 'pre_prod')).rejects.toThrow('the next environment is prod');
  });

  it('keeps secrets out of the record, and long hook output out of the body', async () => {
    const opened = await openedRelease();
    opened.tick('uat');

    await promote(opened, 'staging', {
      runHook: answers('pass', `ghp_${'x'.repeat(36)} ${'long '.repeat(40_000)}`),
    });

    const written = [opened.parent.body, ...opened.parent.comments.map((c) => c.body)].join('\n');
    expect(written).toContain('[REDACTED]');
    expect(written).not.toContain('ghp_');
    expect(opened.parent.body.length).toBeLessThan(10_000);
  });

  it('stops without writing when it is aborted during a hook', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    const controller = new AbortController();

    const stopped = promote(opened, 'staging', {
      signal: controller.signal,
      runHook: async (hook) => {
        controller.abort();
        return { status: 'fail', summary: 'stopped', label: hook.label, durationMs: 1 };
      },
    });

    await expect(stopped).rejects.toThrow('aborted');
    expect(opened.github.writes).toEqual([]);
  });

  it('needs the Deploy sub-issue before it writes anything', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    opened.parent.subIssues = [];

    await expect(promote(opened, 'staging')).rejects.toThrow('mishka open 1.4.0 --resume');
    expect(opened.github.writes).toEqual([]);
  });

  it('does not pass a command gate over a repo that mishka.yml no longer lists', async () => {
    const opened = await openedRelease();
    opened.tick('uat');
    const config = { ...opened.config, repos: opened.config.repos.slice(1) };

    await expect(promote({ ...opened, config }, 'staging')).rejects.toThrow(
      'no longer lists "api"',
    );
    expect(opened.github.writes).toEqual([]);
  });

  it('promotes from an environment with no gates', async () => {
    const opened = await openedRelease(
      CENTRAL.replace(/ {4}gates:[^]*(?=repos:)/, '  - name: prod\n'),
    );

    await promote(opened, 'prod');

    expect(env(opened)).toBe('prod');
  });
});
