import type { GitHubClient } from '../github/client.js';
import type { SandboxPlan, SandboxStep, StepResult } from './plan.js';

export { sandboxBlueprint, SANDBOX_TOPIC } from './blueprint.js';
export type { SandboxBlueprint } from './blueprint.js';
export { NEW_ORG_URL, SandboxError } from './errors.js';
export { planSandbox } from './plan.js';
export type { PlanOptions, SandboxPlan, SandboxStep, StepResult } from './plan.js';
export { missingSandboxScopes, SANDBOX_SCOPES } from './scopes.js';

export interface AppliedStep {
  step: SandboxStep;
  /** From 1. */
  index: number;
  total: number;
  /** Set when the step went on without doing everything. */
  warning?: string;
}

export interface AppliedSandbox {
  /** Steps that ran. */
  applied: number;
  projectUrl: string;
}

/** Runs the steps in order, calling `onStep` after each. A failing step stops the run. */
export async function applySandbox(
  _client: GitHubClient,
  plan: SandboxPlan,
  onStep: (applied: AppliedStep) => void = () => {},
): Promise<AppliedSandbox> {
  const total = plan.steps.length;
  let index = 0;
  for (const step of plan.steps) {
    const result: StepResult = await step.apply();
    index += 1;
    onStep({ step, index, total, ...(result ? { warning: result.warning } : {}) });
  }
  return { applied: total, projectUrl: plan.links.project };
}
