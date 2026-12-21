/**
 * Every step definition goes through `step`, so that the list of definitions can be read
 * without running a scenario: the unit test that checks every feature step has a definition
 * uses it.
 */
import { defineParameterType, Given, Then, When } from 'quickpickle';
import { slowStep } from '../src/timing.js';
import type { E2EWorld } from './world.js';

export type Kind = 'Given' | 'When' | 'Then';

export interface StepDefinition {
  kind: Kind;
  expression: string;
  // Step arguments come from the expression's parameter types.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: (world: E2EWorld, ...args: any[]) => Promise<void> | void;
}

export const definitions: StepDefinition[] = [];

/** The parameter types the features use, beside Cucumber's built-in ones. */
export const PARAMETER_TYPES = [
  { name: 'service', regexp: /api|web|worker/ },
  { name: 'env', regexp: /uat|prod/ },
  { name: 'event', regexp: /[a-z]+\.[a-z]+/ },
] as const;

for (const type of PARAMETER_TYPES) {
  defineParameterType({
    name: type.name,
    regexp: type.regexp,
    transformer: (value: string) => value,
  });
}

const register = { Given, When, Then };

export function step(kind: Kind, expression: string, run: StepDefinition['run']): void {
  definitions.push({ kind, expression, run });
  register[kind](expression, timed(kind, expression, run));
}

/** Prints a step that took longer than the run's threshold, so slow spots show up live. */
function timed(kind: Kind, expression: string, run: StepDefinition['run']): StepDefinition['run'] {
  return async (world, ...args) => {
    const start = performance.now();
    try {
      await run(world, ...args);
    } finally {
      const line = slowStep(
        `${kind} ${world.info.step ?? expression}`,
        performance.now() - start,
        world.suite?.settings.slowStepMs ?? 5000,
      );
      if (line) console.log(line);
    }
  };
}
