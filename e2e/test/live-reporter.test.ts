import { describe, expect, it } from 'vitest';
import type { TestCase } from 'vitest/node';
import { LiveReporter, shortError } from '../src/live-reporter.js';

const testCase = (name: string, result: unknown, duration = 1500) =>
  ({ name, result: () => result, diagnostic: () => ({ duration }) }) as unknown as TestCase;

describe('Live progress', () => {
  it("prints a failure's error as soon as the case fails", () => {
    const lines: string[] = [];
    const reporter = new LiveReporter((line) => lines.push(line));
    reporter.onTestCaseReady(testCase('B1 Last approval ticked', undefined));
    reporter.onTestCaseResult(
      testCase('B1 Last approval ticked', {
        state: 'failed',
        errors: [{ message: 'x', stack: 'WaitTimeoutError: gate.passed never appeared' }],
      }),
    );
    expect(lines[0]).toBe('▶ B1 Last approval ticked');
    expect(lines[1]).toContain('✗ B1 Last approval ticked (1.5s)');
    expect(lines[1]).toContain('WaitTimeoutError: gate.passed never appeared');
  });

  it('prints passes and skips with their reason', () => {
    const lines: string[] = [];
    const reporter = new LiveReporter((line) => lines.push(line));
    reporter.onTestCaseResult(testCase('A2 Open a release', { state: 'passed', errors: [] }));
    reporter.onTestCaseResult(
      testCase('B4 Sign-off', { state: 'skipped', note: 'no second account' }),
    );
    expect(lines).toEqual([
      '✓ A2 Open a release (1.5s)',
      '↓ B4 Sign-off (skipped: no second account)',
    ]);
  });

  it('keeps a long error short', () => {
    const text = shortError(Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n'));
    expect(text.split('\n')).toHaveLength(26);
    expect(text).toContain('15 more lines in the report');
  });
});
