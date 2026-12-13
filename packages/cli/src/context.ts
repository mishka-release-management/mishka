import type { EventEmitter } from 'node:events';
import { createGitHubClient, originRepo, type GitHubClient, type Logger } from '@mishka/core';
import { createOutput, type Output } from './output.js';
import { terminalPrompter, type Prompter } from './prompts.js';

/** Everything a command touches outside itself, so tests can replace it. */
export interface CliContext {
  cwd: string;
  output: Output;
  /** Undefined when there is no terminal to ask in. */
  prompter: Prompter | undefined;
  /** The one client of this run, built on first use. Rejects when there is no token. */
  github(): Promise<GitHubClient>;
  originRepo(directory: string): Promise<string | undefined>;
  /** Where `SIGINT` and `SIGTERM` arrive. */
  signals: Pick<EventEmitter, 'on' | 'off'>;
}

export interface ContextOptions extends Partial<Omit<CliContext, 'github'>> {
  createClient?: (logger: Logger) => Promise<GitHubClient>;
  env?: Record<string, string | undefined>;
}

export function createContext(options: ContextOptions = {}): CliContext {
  const {
    cwd = process.cwd(),
    output = createOutput(),
    env = process.env,
    createClient = (logger) => createGitHubClient({ logger }),
  } = options;

  const logger: Logger = {
    debug: (message) => {
      if (env['MISHKA_DEBUG']) output.fail(message);
    },
    info: (message) => output.note(message),
    warn: (message) => output.fail(message),
    error: (message) => output.fail(message),
  };

  let client: Promise<GitHubClient> | undefined;

  return {
    cwd,
    output,
    prompter:
      'prompter' in options ? options.prompter : process.stdin.isTTY ? terminalPrompter : undefined,
    github: () => (client ??= createClient(logger)),
    originRepo: options.originRepo ?? originRepo,
    signals: options.signals ?? process,
  };
}
