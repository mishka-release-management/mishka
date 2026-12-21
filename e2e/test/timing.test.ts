import { describe, expect, it } from 'vitest';
import { slowStep, Timings } from '../src/timing.js';

describe('Timings', () => {
  it('sums the setup phases and lists the slowest first, even when one throws', async () => {
    let now = 0;
    const timings = new Timings(() => now);
    await timings.time('app', async () => {
      now += 2_000;
    });
    await timings
      .time('reset', async () => {
        now += 50_000;
        throw new Error('boom');
      })
      .catch(() => undefined);
    expect(timings.summary('[A] setup')).toBe('[A] setup 52.0s: reset 50.0s · app 2.0s');
  });

  it('prints only steps at or over the threshold', () => {
    expect(slowStep('When mishka open 0.1.0 runs', 45_200, 5_000)).toBe(
      '  ⏱  45.2s  When mishka open 0.1.0 runs',
    );
    expect(slowStep('Given a thing', 1_000, 5_000)).toBeUndefined();
  });
});
