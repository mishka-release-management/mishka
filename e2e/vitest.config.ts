import { fileURLToPath } from 'node:url';
import { quickpickle } from 'quickpickle';
import { defineConfig } from 'vitest/config';

const MINUTE = 60_000;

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
    setupFiles: ['steps/index.ts'],
    // The suites share one sandbox org, so one feature runs at a time.
    fileParallelism: false,
    testTimeout: 60 * MINUTE,
    hookTimeout: 20 * MINUTE,
    // An HTML report in reports/html after every run; open it with `pnpm report`.
    reporters: [
      'default',
      ['html', { outputDir: 'reports/html' }],
      ...(process.env.CI ? (['junit'] as const) : []),
    ],
    outputFile: { junit: 'reports/junit.xml' },
  },
});
