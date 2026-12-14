/**
 * The one way a command changes an issue body. People tick boxes while Mishka rewrites the same
 * text, so every change is computed from a fresh read and refused if the body moved since.
 */
import { getIssue, postComment, updateIssueBody } from '../github/adapters/issues.js';
import type { Issue, IssueRef } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { GitHubApiError, GitHubConflictError } from '../github/errors.js';
import { renderEventComment, type AuditEvent } from '../state/events.js';

/** The first write and one retry. */
const ATTEMPTS = 2;

/** What a change wants written: the new body, and the events that record it. */
export interface IssueChange {
  body: string;
  events?: AuditEvent[];
}

/** The body changed under Mishka twice in a row, so it gave up without writing. */
export class IssueConflictError extends GitHubConflictError {
  override name = 'IssueConflictError';
}

/** The body was written, but some of the events that record the change were not posted. */
export class UnpostedEventsError extends GitHubApiError {
  override name = 'UnpostedEventsError';
  /** In the order they should have been posted. */
  readonly events: AuditEvent[];

  constructor({ repo, number }: IssueRef, events: AuditEvent[], reason: string) {
    super(
      `${repo}#${number} was updated, but posting to it failed: ${reason}\n` +
        `These audit events were not recorded:\n` +
        events.map((event) => JSON.stringify(event)).join('\n'),
    );
    this.events = events;
  }
}

/**
 * Posts in order and stops at the first failure, so that no event lands before an earlier one.
 * `comments` are `events` as rendered.
 *
 * @throws UnpostedEventsError holding the events from the failed one on.
 */
export async function postEvents(
  client: GitHubClient,
  issue: IssueRef,
  events: AuditEvent[],
  comments: string[],
): Promise<void> {
  for (const [index, body] of comments.entries()) {
    try {
      await postComment(client, { ...issue, body });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new UnpostedEventsError(issue, events.slice(index), reason);
    }
  }
}

/**
 * Reads the issue, applies `change` to it and writes the result, unless the body was edited in
 * between: then it reads again and applies `change` to the fresh issue, once. The events of the
 * write that went through are posted after it; those of a refused write are dropped.
 *
 * `change` must be pure, with no writes of its own, because it can run twice.
 *
 * Once `signal` is aborted the body is not written, and the call rejects with its reason.
 *
 * Returns the issue as written. Its `updatedAt` is from the body write, so it is already out of
 * date when events were posted.
 *
 * @throws IssueConflictError when the retry is refused too; nothing was written.
 * @throws UnpostedEventsError when the body was written but an event could not be posted.
 */
export async function updateIssueGuarded(
  client: GitHubClient,
  issue: IssueRef,
  change: (current: Issue) => IssueChange | Promise<IssueChange>,
  { signal }: { signal?: AbortSignal } = {},
): Promise<{ issue: Issue; events: AuditEvent[] }> {
  for (let attempt = 1; ; attempt += 1) {
    const current = await getIssue(client, issue);
    const { body, events = [] } = await change(current);
    // Rendered ahead of the write, so that an invalid event stops it rather than getting lost.
    const comments = events.map(renderEventComment);

    let updatedAt: string;
    try {
      updatedAt = await updateIssueBody(client, {
        ...issue,
        body,
        guard: current.updatedAt,
        expectedBody: current.body,
        ...(signal && { signal }),
      });
    } catch (error) {
      if (!(error instanceof GitHubConflictError)) throw error;
      if (attempt < ATTEMPTS) continue;
      throw new IssueConflictError(
        `${issue.repo}#${issue.number} changed twice while Mishka was updating it; ` +
          'nothing was written. Run the command again.',
        error,
      );
    }

    await postEvents(client, issue, events, comments);
    return { issue: { ...current, body, updatedAt }, events };
  }
}
