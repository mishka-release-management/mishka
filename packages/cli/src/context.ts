import type { EventEmitter } from 'node:events';
import {
  anonymousAuth,
  appJwtAuth,
  createGitHubClient,
  originRepo,
  type AppCredentials,
  type GitHubClient,
  type Logger,
} from '@mishka-release/core';
import { openBrowser } from './open-browser.js';
import { createOutput, type Output } from './output.js';
import { terminalPrompter, type Prompter } from './prompts.js';

/** Everything a command touches outside itself, so tests can replace it. */
export interface CliContext {
  cwd: string;
  /** The process environment. */
  env: Readonly<Record<string, string | undefined>>;
  output: Output;
  /** Undefined when there is no terminal to ask in. */
  prompter: Prompter | undefined;
  /** The one client of this run, built on first use. Rejects when there is no token. */
  github(): Promise<GitHubClient>;
  /** A client that sends no token, for endpoints that need none. */
  anonymousGithub(): Promise<GitHubClient>;
  /** A client that acts as the App itself. Rejects when the credentials are unusable. */
  appGithub(credentials: AppCredentials): Promise<GitHubClient>;
  originRepo(directory: string): Promise<string | undefined>;
  openBrowser(url: string): Promise<void>;
  /** Calls `expire` once `ms` have passed. The returned function cancels that. */
  startTimer(ms: number, expire: () => void): () => void;
  /** Where `SIGINT` and `SIGTERM` arrive. */
  signals: Pick<EventEmitter, 'on' | 'off'>;
}

export interface ContextOptions extends Partial<
  Omit<CliContext, 'github' | 'anonymousGithub' | 'appGithub'>
> {
  createClient?: (logger: Logger) => Promise<GitHubClient>;
  /** Replaces the global `fetch` of the anonymous and App clients, for tests. */
  fetch?: typeof globalThis.fetch;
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
    env,
    output,
    prompter:
      'prompter' in options ? options.prompter : process.stdin.isTTY ? terminalPrompter : undefined,
    github: () => (client ??= createClient(logger)),
    // No logger: Octokit's warnings quote the URL, which here holds the manifest code.
    anonymousGithub: () =>
      createGitHubClient({
        auth: anonymousAuth,
        ...(options.fetch ? { fetch: options.fetch } : {}),
      }),
    appGithub: async (credentials) =>
      createGitHubClient({
        auth: appJwtAuth(credentials),
        logger,
        ...(options.fetch ? { fetch: options.fetch } : {}),
      }),
    originRepo: options.originRepo ?? originRepo,
    openBrowser: options.openBrowser ?? openBrowser,
    startTimer:
      options.startTimer ??
      ((ms, expire) => {
        const timer = setTimeout(expire, ms);
        return () => clearTimeout(timer);
      }),
    signals: options.signals ?? process,
  };
}
