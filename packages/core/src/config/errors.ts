import type { z } from 'zod';

export interface ConfigIssue {
  /** Where in the file, such as `repos[1].name`. Empty for the top level. */
  path: string;
  message: string;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
  readonly file: string;
  readonly issues: readonly ConfigIssue[];

  constructor(file: string, issues: readonly ConfigIssue[]) {
    super(
      issues
        .map(({ path, message }) => `${message} (${path ? `at ${path} ` : ''}in ${file})`)
        .join('\n'),
    );
    this.file = file;
    this.issues = issues;
  }
}

/** There is no `mishka.yml`, as opposed to one that is wrong. */
export class ConfigNotFoundError extends ConfigError {}

/** Every repo file that failed to parse, so all of them can be fixed in one pass. */
export class ConfigLoadError extends Error {
  override readonly name = 'ConfigLoadError';
  readonly errors: readonly ConfigError[];

  constructor(errors: readonly ConfigError[]) {
    super(errors.map((error) => error.message).join('\n'));
    this.errors = errors;
  }
}

const formatPath = (path: readonly PropertyKey[]) =>
  path.reduce<string>((out, part) => {
    if (typeof part === 'number') return `${out}[${part}]`;
    return out ? `${out}.${String(part)}` : String(part);
  }, '');

/** Turns zod issues into messages a person can act on. */
export function toConfigIssues(issues: readonly z.core.$ZodIssue[]): ConfigIssue[] {
  return issues.flatMap((issue) => {
    const path = formatPath(issue.path);
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ path, message: `Unknown key "${key}"` }));
    }
    const key = issue.path.at(-1);
    if (issue.code === 'invalid_type' && issue.input === undefined && key !== undefined) {
      return [{ path, message: `Missing required key "${String(key)}"` }];
    }
    return [{ path, message: issue.message }];
  });
}
