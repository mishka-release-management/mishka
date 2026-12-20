/**
 * Checks the feature files and the package wiring without running a scenario: every step has
 * one definition, every test plan case is there by its ID, and the e2e package stays out of the
 * unit tests and out of npm.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CucumberExpression,
  ParameterType,
  ParameterTypeRegistry,
} from '@cucumber/cucumber-expressions';
import { parseGherkin } from 'quickpickle';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/settings.js';
import { definitions, PARAMETER_TYPES } from '../steps/registry.js';
import '../steps/index.js';
import config from '../vitest.config.js';

const FEATURES = join(REPO_ROOT, 'e2e', 'features');

interface Step {
  text: string;
  line: number;
}
interface Scenario {
  name: string;
  tags: string[];
  steps: Step[];
  examples: Record<string, string>[];
}

function scenarios(file: string): { tags: string[]; scenarios: Scenario[] } {
  const document = parseGherkin(readFileSync(join(FEATURES, file), 'utf8'));
  const feature = document.feature!;
  return {
    tags: feature.tags.map((tag) => tag.name),
    scenarios: feature.children.flatMap(({ scenario }) =>
      scenario
        ? [
            {
              name: scenario.name,
              tags: scenario.tags.map((tag) => tag.name),
              steps: scenario.steps.map((step) => ({ text: step.text, line: step.location.line })),
              examples: scenario.examples.flatMap((table) =>
                table.tableBody.map((row) =>
                  Object.fromEntries(
                    (table.tableHeader?.cells ?? []).map((cell, i) => [
                      cell.value,
                      row.cells[i]?.value ?? '',
                    ]),
                  ),
                ),
              ),
            },
          ]
        : [],
    ),
  };
}

const files = readdirSync(FEATURES)
  .filter((file) => file.endsWith('.feature'))
  .sort();

const registry = new ParameterTypeRegistry();
for (const type of PARAMETER_TYPES) {
  registry.defineParameterType(
    new ParameterType(type.name, type.regexp, String, (value: string) => value, true, false),
  );
}
const expressions = definitions.map((definition) => ({
  definition,
  expression: new CucumberExpression(definition.expression, registry),
}));

/** Every step text a scenario runs, with Scenario Outline placeholders filled in. */
function stepTexts(scenario: Scenario): Step[] {
  if (scenario.examples.length === 0) return scenario.steps;
  return scenario.examples.flatMap((row) =>
    scenario.steps.map((step) => ({
      ...step,
      text: step.text.replace(/<([^>]+)>/g, (_, name: string) => row[name] ?? `<${name}>`),
    })),
  );
}

describe('Scenarios from the test plan', () => {
  it('Missing step: every step in every feature has exactly one definition', () => {
    const problems: string[] = [];
    for (const file of files) {
      for (const scenario of scenarios(file).scenarios) {
        for (const step of stepTexts(scenario)) {
          const matches = expressions.filter(
            ({ expression }) => expression.match(step.text) !== null,
          );
          if (matches.length !== 1) {
            problems.push(`${file}:${step.line} "${step.text}" has ${matches.length} definitions`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('Case ID in the test name: all 72 cases are there, each named with its ID', () => {
    const ids = new Set<string>();
    for (const file of files) {
      for (const scenario of scenarios(file).scenarios) {
        const id = /^([A-F]\d+) /.exec(scenario.name)?.[1];
        expect(id, `"${scenario.name}" starts with a case ID`).toBeDefined();
        ids.add(id!);
      }
    }
    const expected = [
      ...Array.from({ length: 20 }, (_, i) => `A${i + 1}`),
      ...Array.from({ length: 15 }, (_, i) => `B${i + 1}`),
      ...Array.from({ length: 10 }, (_, i) => `C${i + 1}`),
      ...Array.from({ length: 9 }, (_, i) => `D${i + 1}`),
      ...Array.from({ length: 9 }, (_, i) => `E${i + 1}`),
      ...Array.from({ length: 9 }, (_, i) => `F${i + 1}`),
    ];
    expect(expected).toHaveLength(72);
    // B0, D0 and E0 open the release a suite works on; they are setup, not cases.
    expect([...ids].filter((id) => !id.endsWith('0') || id.length > 2).sort()).toEqual(
      expected.sort(),
    );
  });

  it('Suite selection: every feature has its suite tag and runs in order', () => {
    for (const file of files) {
      const { tags } = scenarios(file);
      expect(tags, file).toContain(`@suite-${file[0]}`);
      expect(tags, file).not.toContain('@concurrent');
    }
    // Scenarios run top to bottom: features one at a time, scenarios never concurrent.
    expect(config.test?.fileParallelism).toBe(false);
    expect(config.test?.sequence?.concurrent).not.toBe(true);
  });

  it('Known issue still open: scenarios tagged @known name why', () => {
    for (const file of files) {
      for (const scenario of scenarios(file).scenarios.filter((s) => s.tags.includes('@known'))) {
        expect(
          scenario.tags.some((tag) => /^@(K\d+|plan-[a-z]\d+)$/.test(tag)),
          scenario.name,
        ).toBe(true);
      }
    }
  });
});

describe('Private e2e package', () => {
  it('Runs from the workspace: the package is a workspace member that runs the features', () => {
    const workspace = readFileSync(join(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toMatch(/^\s*- e2e$/m);
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'e2e', 'package.json'), 'utf8'));
    expect(pkg.scripts.test).toBe('vitest run');
    for (const dependency of ['app', 'cli', 'core']) {
      expect(pkg.dependencies[`@mishka-release/${dependency}`]).toBe('workspace:*');
    }
  });

  it('Not part of the unit tests: the root config collects no feature file', async () => {
    const { default: config } = await import('../../vitest.config.js');
    const include = (config as { test: { include: string[] } }).test.include;
    expect(include.some((pattern) => pattern.includes('.feature'))).toBe(false);
    expect(include.some((pattern) => pattern.startsWith('e2e/features'))).toBe(false);
  });

  it('Never published: the package is private and changesets do not version it', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'e2e', 'package.json'), 'utf8'));
    expect(pkg.private).toBe(true);
    expect(pkg.name).toBe('@mishka-release/e2e');
    const changesets = JSON.parse(
      readFileSync(join(REPO_ROOT, '.changeset', 'config.json'), 'utf8'),
    );
    expect(changesets.privatePackages).toEqual({ version: false, tag: false });
  });

  it('Known issue fixed: @known runs as an expected failure, so a pass fails the run', async () => {
    const source = readFileSync(join(REPO_ROOT, 'e2e', 'vitest.config.ts'), 'utf8');
    expect(source).toMatch(/failTags: \['@known'\]/);
  });
});
