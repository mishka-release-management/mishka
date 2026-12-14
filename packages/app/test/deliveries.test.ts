import { describe, expect, it } from 'vitest';
import { DeliveryLog } from '../src/deliveries.js';

const DAY = 24 * 60 * 60 * 1000;

describe('DeliveryLog', () => {
  it('accepts an ID once', () => {
    const log = new DeliveryLog();
    expect(log.accept('abc')).toBe(true);
    expect(log.accept('abc')).toBe(false);
  });

  it('forgets an ID 24 hours after it was accepted, however often it came back', () => {
    let time = 0;
    const log = new DeliveryLog({ now: () => time });
    log.accept('abc');
    time = DAY - 1;
    expect(log.accept('abc')).toBe(false);
    time = DAY;
    expect(log.accept('abc')).toBe(true);
    expect(log.accept('abc')).toBe(false);
  });

  it('keeps the 10,000 most recently used IDs', () => {
    const log = new DeliveryLog();
    for (let i = 0; i < 10_000; i += 1) log.accept(`id-${i}`);
    // Seeing id-0 again makes id-1 the oldest.
    expect(log.accept('id-0')).toBe(false);
    log.accept('one-more');
    expect(log.accept('id-0')).toBe(false);
    expect(log.accept('id-2')).toBe(false);
    expect(log.accept('id-1')).toBe(true);
  });
});
