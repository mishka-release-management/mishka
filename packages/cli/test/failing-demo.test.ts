import { expect, it } from 'vitest';

it('fails on purpose to show that CI blocks it', () => {
  expect(1).toBe(2);
});
