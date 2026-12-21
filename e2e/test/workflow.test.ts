import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import config from '../vitest.config.js';

interface Step {
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface Workflow {
  on: Record<string, unknown>;
  concurrency: { group: string; 'cancel-in-progress': boolean };
  jobs: Record<string, { environment?: string; steps: Step[] }>;
}

const workflow = parse(
  readFileSync(new URL('../../.github/workflows/e2e.yml', import.meta.url), 'utf8'),
) as Workflow;
const job = workflow.jobs.e2e;
if (job === undefined) throw new Error('e2e.yml has no e2e job');
const steps = job.steps;
const runs = steps.map((step) => step.run ?? '').join('\n');

describe('CI workflow', () => {
  it('Push to develop: builds the image from the commit and runs every suite', () => {
    expect(workflow.on.push).toEqual({ branches: ['develop'] });
    expect(runs).toContain('docker build --tag mishka-app:e2e .');
    const suites = steps.find((step) => step.env?.E2E_APP !== undefined);
    expect(suites?.env?.E2E_APP).toBe('container');
    expect(suites?.env?.E2E_IMAGE).toBe('mishka-app:e2e');
    expect(suites?.run).toMatch(/''\) pnpm test ;;/);
  });

  it('Pull request from a fork: never runs on pull requests and keeps secrets in the e2e environment', () => {
    expect(Object.keys(workflow.on)).not.toContain('pull_request');
    expect(Object.keys(workflow.on)).not.toContain('pull_request_target');
    expect(job.environment).toBe('e2e');
  });

  it('One run at a time: queues behind a running e2e run instead of cancelling it', () => {
    expect(workflow.concurrency).toEqual({ group: 'e2e', 'cancel-in-progress': false });
  });

  it('Results kept: always uploads the HTML and JUnit reports and App logs', () => {
    const upload = steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(upload?.if).toBe('always()');
    expect(upload?.with?.path).toBe('e2e/reports/');
    expect(config.test?.reporters).toContainEqual([
      'html',
      { outputDir: expect.stringMatching(/\/e2e\/reports\/html$/) },
    ]);
  });

  it('checks the cloudflared download against a pinned checksum', () => {
    expect(runs).toContain('sha256sum --check --strict');
  });
});
