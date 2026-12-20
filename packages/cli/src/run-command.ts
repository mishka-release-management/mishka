import { GitHubApiError } from '@mishka-release/core';
import type { CliContext } from './context.js';
import { printable } from './output.js';

/** 0 success, 1 validation or gate failure, 2 GitHub API or auth error, 130 interrupted. */
export type ExitCode = 0 | 1 | 2 | 130;

/** GitHub and interrupt errors carry their own code; everything else is a failure. */
export function exitCodeFor(error: unknown): ExitCode {
  const code = (error as { exitCode?: unknown } | null)?.exitCode;
  return code === 2 || code === 130 ? code : 1;
}

/** The one error handler: every command runs inside it. */
export async function runCommand(
  context: CliContext,
  command: (context: CliContext) => Promise<void>,
): Promise<ExitCode> {
  // Wraps `github` to learn whether the command used it, without building a client to ask.
  let client: ReturnType<CliContext['github']> | undefined;
  const tracked: CliContext = { ...context, github: () => (client = context.github()) };

  try {
    await command(tracked);
    return 0;
  } catch (error) {
    // Messages can quote issue titles and comments.
    context.output.fail(printable(error instanceof Error ? error.message : String(error)));
    if (error instanceof GitHubApiError && error.status === 401) {
      context.output.fail('Check GH_TOKEN, or run "gh auth login".');
    }
    return exitCodeFor(error);
  } finally {
    // A client that could not be built has no calls to report.
    await client?.then(
      (built) => built.reportCallBudget(),
      () => {},
    );
  }
}
