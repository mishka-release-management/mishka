/**
 * Prints each case as it starts and finishes, with a failure's error straight away, so a long
 * run shows what broke without waiting for the summary at the end.
 */
import type { Reporter, TestCase } from 'vitest/node';

const MAX_LINES = 25;

/** The first lines of an error, enough to see what broke. */
export function shortError(message: string): string {
  const lines = message.trimEnd().split('\n');
  const kept = lines.slice(0, MAX_LINES).map((line) => `    ${line}`);
  if (lines.length > MAX_LINES)
    kept.push(`    … ${lines.length - MAX_LINES} more lines in the report`);
  return kept.join('\n');
}

const seconds = (ms: number | undefined) => `${((ms ?? 0) / 1000).toFixed(1)}s`;

export class LiveReporter implements Reporter {
  constructor(private readonly write: (line: string) => void = (line) => console.log(line)) {}

  onTestCaseReady(testCase: TestCase) {
    this.write(`▶ ${testCase.name}`);
  }

  onTestCaseResult(testCase: TestCase) {
    const result = testCase.result();
    const took = seconds(testCase.diagnostic()?.duration);
    if (result.state === 'passed') this.write(`✓ ${testCase.name} (${took})`);
    else if (result.state === 'skipped')
      this.write(`↓ ${testCase.name} (skipped${result.note ? `: ${result.note}` : ''})`);
    else if (result.state === 'failed') {
      const errors = result.errors
        .map((error) => shortError(error.stack ?? error.message))
        .join('\n');
      this.write(`✗ ${testCase.name} (${took})\n${errors}\n`);
    }
  }
}
