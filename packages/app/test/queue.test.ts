import { describe, expect, it } from 'vitest';
import { releaseKey, ReleaseQueue } from '../src/queue.js';
import { deferred, settle } from './helpers.js';

/** A task that records when it starts and ends, and ends only when released. */
function task(log: string[], name: string) {
  const gate = deferred();
  return {
    release: gate.resolve,
    run: async () => {
      log.push(`start ${name}`);
      await gate.promise;
      log.push(`end ${name}`);
    },
  };
}

describe('ReleaseQueue', () => {
  it('Events for one release arrive together', async () => {
    const queue = new ReleaseQueue();
    const log: string[] = [];
    const first = task(log, 'first');
    const second = task(log, 'second');
    const key = releaseKey('acme/meta', 42);
    const done = [queue.run(key, first.run), queue.run(key, second.run)];

    second.release();
    await settle();
    expect(log).toEqual(['start first']);

    first.release();
    await Promise.all(done);
    expect(log).toEqual(['start first', 'end first', 'start second', 'end second']);
  });

  it('Events for different releases', async () => {
    const queue = new ReleaseQueue();
    const log: string[] = [];
    const a = task(log, '42');
    const b = task(log, '57');
    const done = [
      queue.run(releaseKey('acme/meta', 42), a.run),
      queue.run(releaseKey('acme/meta', 57), b.run),
    ];

    await settle();
    expect(log).toEqual(['start 42', 'start 57']);
    a.release();
    b.release();
    await Promise.all(done);
  });

  it('does not let a failed task block the next, and drops drained keys', async () => {
    const queue = new ReleaseQueue();
    const log: string[] = [];
    const next = task(log, 'next');
    const failed = queue.run('k', () => {
      throw new Error('boom');
    });
    const done = queue.run('k', next.run);
    expect(queue.size).toBe(1);

    await expect(failed).rejects.toThrow('boom');
    await settle();
    expect(log).toEqual(['start next']);
    expect(queue.size).toBe(1);

    next.release();
    await done;
    await settle();
    expect(queue.size).toBe(0);
  });

  it('is idle only once nothing runs, waits or is held', async () => {
    const queue = new ReleaseQueue();
    const log: string[] = [];
    const only = task(log, 'only');
    let idle = false;
    const release = queue.hold('delivery one');
    void queue.idle().then(() => (idle = true));
    const done = queue.run('k', only.run);

    expect(queue.pending()).toEqual(['k', 'delivery one']);
    only.release();
    await done;
    await settle();
    expect(idle).toBe(false);

    release();
    release();
    await settle();
    expect(idle).toBe(true);
    expect(queue.pending()).toEqual([]);
    await queue.idle();
  });

  it('names one release the same however the repository is cased', () => {
    expect(releaseKey('Acme/Meta', 42)).toBe('acme/meta#42');
  });
});
