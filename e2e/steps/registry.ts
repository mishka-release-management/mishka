/**
 * Every step definition goes through `step`, so that the list of definitions can be read
 * without running a scenario: the unit test that checks every feature step has a definition
 * uses it.
 */
import { defineParameterType, Given, Then, When } from 'quickpickle';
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
  register[kind](expression, run);
}
