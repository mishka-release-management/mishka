import { fileURLToPath } from 'node:url';
import { quickpickle } from 'quickpickle';
import { defineConfig } from 'vitest/config';
import { LiveReporter } from './src/live-reporter.js';

const MINUTE = 60_000;

/** Vitest's own hint gives a path relative to e2e/; this one works from anywhere. */
const reportHint = {
  onTestRunEnd() {
    console.log('\nOpen the HTML report with: pnpm --filter @mishka-release/e2e report\n');
  },
};

export default defineConfig({
  plugins: [
    quickpickle({
      // A step may wait for a deploy run, which waits for a runner.
      stepTimeout: 15 * MINUTE,
      // A scenario tagged with a known issue must fail; once it passes, the run fails.
      failTags: ['@known'],
      // Scenarios in a feature already run in order; Vitest 5 has no test.sequential.
      sequentialTags: [],
      concurrentTags: [],
    }),
  ],
  resolve: {
    alias: {
      '@mishka-release/core': fileURLToPath(
        new URL('../packages/core/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['features/**/*.feature'],
    globalSetup: ['global-setup.ts'],
    setupFiles: ['steps/index.ts'],
    // The suites share one sandbox org, so one feature runs at a time.
    fileParallelism: false,
    testTimeout: 60 * MINUTE,
    hookTimeout: 20 * MINUTE,
    // An HTML report in reports/html after every run; open it with `pnpm report`.
    reporters: [
      // The summary waits for the end; LiveReporter prints each case and its error as it ends.
      'default',
      new LiveReporter(),
      reportHint,
      // Absolute, so the report lands in e2e/reports whatever the working directory.
      ['html', { outputDir: fileURLToPath(new URL('reports/html', import.meta.url)) }],
      ...(process.env.CI ? (['junit'] as const) : []),
    ],
    outputFile: { junit: 'reports/junit.xml' },
  },
});
