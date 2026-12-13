/** All release logic lives in this package; the CLI and the App only call it. */
export const CORE_PACKAGE = '@mishka/core';
export * from './config/index.js';
export {
  addSubIssue,
  createIssue,
  getIssue,
  listComments,
  listSubIssues,
  postComment,
  updateIssueBody,
} from './github/adapters/issues.js';
export type { Issue, IssueComment, IssueRef } from './github/adapters/issues.js';
export { selfManagedTokenAuth } from './github/auth.js';
export type { AuthStrategy, GhRunner, SelfManagedAuthOptions } from './github/auth.js';
export { createGitHubClient } from './github/client.js';
export type { CallCounts, GitHubClient, GitHubClientOptions } from './github/client.js';
export { GitHubApiError, GitHubAuthError } from './github/errors.js';
export type { RateLimit } from './github/errors.js';
export { GitHubConflictError } from './github/errors.js';
export { noopLogger } from './logger.js';
export type { Logger } from './logger.js';
