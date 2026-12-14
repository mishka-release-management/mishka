import { describe, expect, it } from 'vitest';
import { ReleaseUsageError, UnpostedEventsError, waiveGate } from '../../src/index.js';
import { NOW, openedRelease, type Opened } from '../helpers/releases.js';

const waive = async (
  { client, config, release }: Opened,
  gate: string,
  options: { reason?: string; actor?: string; environment?: string } = {},
) =>
  waiveGate(client, config, await release(), {
    gate,
    reason: 'CAB approved offline, CHG0012345',
    at: NOW,
    actor: 'octocat',
    ...options,
  });

describe('waiveGate', () => {
  it('Waive by an owner', async () => {
    const opened = await openedRelease();

    const waived = await waive(opened, 'cr-approved');

    expect(waived).toMatchObject({ environment: 'uat', gate: 'cr-approved' });
    expect(opened.eventsOfType('gate.waived')).toMatchObject([
      {
        gate: 'cr-approved',
        environment: 'uat',
        actor: 'octocat',
        reason: 'CAB approved offline, CHG0012345',
      },
    ]);
    expect(opened.parent.body).toContain(
      '**CR approved:** waived: CAB approved offline, CHG0012345',
    );
  });

  it.each([
    ['Waive by a non-owner', { actor: 'mallory' }, 'not a release owner'],
    ['Waive without a reason', { reason: '  ' }, 'needs a reason'],
    ['refuses a reason that is too long', { reason: 'x'.repeat(1001) }, 'longer than'],
    ['refuses an unknown environment', { environment: 'qa' }, 'uat, staging, prod'],
  ])('%s', async (_name, options, message) => {
    const opened = await openedRelease();

    const failed = waive(opened, 'cr-approved', options);

    await expect(failed).rejects.toThrow(ReleaseUsageError);
    await expect(failed).rejects.toThrow(message);
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses an unknown gate, naming the ones there are', async () => {
    const opened = await openedRelease();

    await expect(waive(opened, 'qa')).rejects.toThrow('Its gates: signoff, cr-approved.');
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses a gate that is already waived', async () => {
    const opened = await openedRelease();
    await waive(opened, 'cr-approved');
    opened.github.writes.length = 0;

    await expect(waive(opened, 'cr-approved')).rejects.toThrow('already been waived');
    expect(opened.github.writes).toEqual([]);
  });

  it('refuses a gate that has already passed', async () => {
    const opened = await openedRelease();
    opened.tick('uat');

    await expect(waive(opened, 'signoff')).rejects.toThrow('already passed');
    expect(opened.github.writes).toEqual([]);
  });

  it('keeps the other waivers on show', async () => {
    const opened = await openedRelease();

    await waive(opened, 'cr-approved', { reason: 'first' });
    await waive(opened, 'signoff', { reason: 'second' });

    expect(opened.parent.body).toContain('**CR approved:** waived: first');
    expect(opened.parent.body).toContain('(waived: second)');
  });

  it('records the waiver once when run again after the event could not be posted', async () => {
    const opened = await openedRelease();
    opened.github.failures.when = (_method, path) => path.endsWith('/comments');
    await expect(waive(opened, 'cr-approved')).rejects.toThrow(UnpostedEventsError);
    opened.github.failures.when = undefined;

    await waive(opened, 'cr-approved');

    expect(opened.eventsOfType('gate.waived')).toHaveLength(1);
  });
});
