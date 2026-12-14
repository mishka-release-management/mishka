/**
 * Cancelling a release: a release owner ends it without release tags and says why. The reason
 * is recorded first, then the issues are closed as not planned, the release issue last, so that
 * running it again after a failure finds the release and finishes.
 */
import type { CentralConfig } from '../config/schema/v1.js';
import { closeIssue, postComment } from '../github/adapters/issues.js';
import type { GitHubClient } from '../github/client.js';
import { redact } from '../prechecks/redact.js';
import {
  isOwner,
  readIssueEvents,
  renderEventComment,
  trustFrom,
  type IgnoredComment,
} from '../state/events.js';
import { operationRunner, releaseParts, type CloseOperationResult } from './close.js';
import type { OpenRelease } from './find.js';
import { ReleaseUsageError } from './record.js';

/** A reason is a sentence or two; it goes into an event. */
const MAX_REASON = 1000;

export const CANCEL_OPERATIONS = [
  { name: 'post-cancelled', description: 'Record release.cancelled with the reason' },
  { name: 'close-sub-issues', description: 'Close the sub-issues as not planned' },
  { name: 'close-release', description: 'Close the release issue as not planned' },
] as const;

export type CancelOperationName = (typeof CANCEL_OPERATIONS)[number]['name'];

export interface CancelOptions {
  reason: string;
  /** The event's time. */
  at: string;
  /** Login of who is cancelling, who must be a release owner. */
  actor: string;
  /** Aborting stops whatever has not started. */
  signal?: AbortSignal;
  /** The App's bot login, in App mode. */
  bot?: string;
}

export interface CancelledRelease {
  version: string;
  issue: { number: number; url: string };
  /** The recorded reason: the first one given, when an earlier run posted it. */
  reason: string;
  operations: CloseOperationResult<CancelOperationName>[];
  ignored: IgnoredComment[];
}

/**
 * Records `release.cancelled` once and closes the release's issues as not planned. Nothing is
 * tagged.
 *
 * @throws ReleaseUsageError when the actor is not a release owner, the reason is blank or too
 * long, or the release is recorded as closed; nothing is written.
 * @throws CloseFailedError naming the operation that failed or was stopped.
 */
export async function cancelRelease(
  client: GitHubClient,
  config: Pick<CentralConfig, 'release'>,
  release: OpenRelease,
  { reason: given, at, actor, signal, bot }: CancelOptions,
): Promise<CancelledRelease> {
  const { repo, issue, version } = release;
  const ref = { repo, number: issue.number };
  const trust = trustFrom(config, bot === undefined ? {} : { bot });

  if (!isOwner(actor, trust)) {
    throw new ReleaseUsageError(`@${actor} is not a release owner, so cannot cancel a release.`);
  }
  let reason = redact(given.trim());
  if (!reason) throw new ReleaseUsageError('A cancellation needs a reason.');
  if (reason.length > MAX_REASON) {
    throw new ReleaseUsageError(`The reason is longer than ${MAX_REASON} characters.`);
  }

  const read = await readIssueEvents(client, ref, trust);
  const recorded = read.events.map(({ event }) => event);
  if (recorded.some(({ type }) => type === 'release.closed')) {
    throw new ReleaseUsageError(
      `Release ${version} is already closed, so cannot be cancelled. ` +
        'Run "mishka close" to finish closing its issues.',
    );
  }
  const cancelled = recorded.find((event) => event.type === 'release.cancelled');

  const { operations, operation } = operationRunner<CancelOperationName>(signal);

  await operation('post-cancelled', async () => {
    if (cancelled) {
      reason = cancelled.reason;
      return false;
    }
    const body = renderEventComment({
      v: 1,
      type: 'release.cancelled',
      version,
      reason,
      at,
      actor,
    });
    await postComment(client, { ...ref, body });
    return true;
  });

  await operation('close-sub-issues', async () => {
    let changed = false;
    for (const number of await releaseParts(client, release)) {
      signal?.throwIfAborted();
      if (await closeIssue(client, { repo, number, reason: 'not_planned' })) changed = true;
    }
    return changed;
  });

  await operation('close-release', () => closeIssue(client, { ...ref, reason: 'not_planned' }));

  return {
    version,
    issue: { number: issue.number, url: issue.url },
    reason,
    operations,
    ignored: read.ignored,
  };
}
