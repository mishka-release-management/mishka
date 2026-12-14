import { stringify } from 'yaml';
import { SCHEMA_BASE_URL } from './json-schema.js';
import { parseCentralConfig } from './parse.js';
import { CentralConfigV1, type CentralConfig } from './schema/v1.js';

/** Stands in for an approver until the user names one. */
export const PLACEHOLDER_APPROVER = '@your-handle';

export interface ScaffoldAnswers {
  /** In the order they deploy. */
  repos: Pick<CentralConfig['repos'][number], 'name' | 'repo' | 'source' | 'target'>[];
  /** In promotion order. */
  environments?: string[];
  /** A GitHub handle such as `@octocat`, who signs off every environment. */
  approver?: string;
  /** The same handle, written to `release.owners`. */
  owner?: string;
}

/** Whether `value` can be used as a repo's `repo` key. */
export const isRepoFullName = (value: string): boolean =>
  CentralConfigV1.shape.repos.element.shape.repo.safeParse(value).success;

/**
 * Renders a new version 1 `mishka.yml`. Throws `ConfigError` rather than return text that
 * would not load.
 */
export function renderCentralConfig(answers: ScaffoldAnswers): string {
  const { repos, environments = ['uat', 'prod'], approver, owner } = answers;
  const header = [`# yaml-language-server: $schema=${SCHEMA_BASE_URL}mishka.schema.json`];
  if (!approver) {
    header.push(`# Replace ${PLACEHOLDER_APPROVER} with the GitHub handles that sign off.`);
  }
  if (!owner) {
    header.push(`# Replace ${PLACEHOLDER_APPROVER} in release.owners with who runs releases.`);
  }

  const body = stringify({
    version: 1,
    release: { owners: [owner ?? PLACEHOLDER_APPROVER] },
    environments: environments.map((name) => ({
      name,
      gates: [{ type: 'signoff', approvers: [approver ?? PLACEHOLDER_APPROVER] }],
    })),
    repos: repos.map(({ name, repo, source, target }) => ({ name, repo, source, target })),
    deploy_order: repos.map(({ name }) => name),
  });

  const example = stringify({
    prechecks: [
      {
        id: 'feature-flags',
        type: 'command',
        run: 'python scripts/check_flags.py',
        label: 'Feature flags configured',
        repos: repos.slice(0, 1).map(({ name }) => name),
      },
    ],
  });
  const prechecks = [
    "# Command prechecks run from this repository, on the release owner's machine. A service repo",
    '# cannot define one; its .mishka.yml can only list the id of one to run for itself.',
    ...example
      .trimEnd()
      .split('\n')
      .map((line) => `# ${line}`),
  ];

  const text = `${header.join('\n')}\n${body}${prechecks.join('\n')}\n`;
  parseCentralConfig(text);
  return text;
}
