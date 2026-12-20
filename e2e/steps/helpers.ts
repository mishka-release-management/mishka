/** What the step definitions share: the current release, events, and the standard waits. */
import { expect } from 'vitest';
import {
  comments,
  events,
  issueState,
  ofType,
  openReleaseIssue,
  type EventOf,
  type EventType,
  type Posted,
} from '../src/release.js';
import { staysTrue, waitFor } from '../src/wait.js';
import type { E2EWorld } from './world.js';

/** The open release, remembered on the suite as the one scenarios talk about. */
export async function currentRelease(world: E2EWorld, version = world.suite.version) {
  const { suite } = world;
  const found = await openReleaseIssue(suite.clients.user, suite.scope, version);
  suite.version = found.version;
  suite.issue = found.issue.number;
  return found;
}

/** The issue number of the release scenarios are working on, open or not. */
export function releaseNumber(world: E2EWorld): number {
  const number = world.suite.issue;
  if (number === undefined) throw new Error('No release has been opened in this suite yet');
  return number;
}

export const releaseEvents = (world: E2EWorld) =>
  events(world.suite.clients.user, world.suite.scope, releaseNumber(world));

/** Waits until exactly `count` events match, then checks no more arrive in the quiet period. */
export async function expectEvents<T extends EventType>(
  world: E2EWorld,
  type: T,
  where: (event: EventOf<T>) => boolean,
  {
    count = 1,
    by,
    what,
    since,
  }: {
    count?: number;
    by?: 'bot' | 'owner';
    what: string;
    /** Count only comments posted after the scenario's baseline. */
    since?: 'baseline';
  },
): Promise<Posted<EventOf<T>>[]> {
  const { settings, scope } = world.suite;
  const author = by === 'bot' ? scope.bot : by === 'owner' ? scope.owner : undefined;
  const seen = since === 'baseline' ? world.baseline?.ids : undefined;
  if (since === 'baseline' && !seen) throw new Error('No baseline: the scenario took no action');
  const read = async () =>
    ofType(await releaseEvents(world), type, where).filter(
      (posted) =>
        (author === undefined || posted.author.toLowerCase() === author.toLowerCase()) &&
        !seen?.has(posted.comment.id),
    );
  await waitFor(read, (found) => found.length >= count, {
    what: `${count} ${what}`,
    timeoutMs: settings.waitMs,
  });
  // A second copy would come within seconds; watch a little before calling it exactly one.
  await staysTrue(read, (found) => found.length === count, {
    what: `exactly ${count} ${what}`,
    timeoutMs: Math.min(settings.quietMs, 10_000),
  });
  return read();
}

/** No new comment on the release issue for the quiet period, from the last snapshot. */
export async function expectNothingPosted(world: E2EWorld): Promise<void> {
  const baseline = world.baseline;
  if (!baseline) throw new Error('Nothing to compare with: no release was known before the action');
  const { clients, scope, settings } = world.suite;
  await staysTrue(
    async () => (await comments(clients.user, scope.metaRepo, baseline.issue)).length,
    (count) => count === baseline.comments,
    { what: `${baseline.comments} comments on the release issue`, timeoutMs: settings.quietMs },
  );
}

export async function expectBodyUnchanged(world: E2EWorld): Promise<void> {
  const baseline = world.baseline!;
  const { body } = await issueState(
    world.suite.clients.user,
    world.suite.scope.metaRepo,
    baseline.issue,
  );
  expect(body).toBe(baseline.body);
}

/** The last CLI run's output, both streams. */
export function output(world: E2EWorld): string {
  if (!world.cli) throw new Error('No mishka command has run in this scenario');
  return `${world.cli.stdout}\n${world.cli.stderr}`;
}

export function json<T = unknown>(world: E2EWorld): T {
  if (!world.cli) throw new Error('No mishka command has run in this scenario');
  try {
    return JSON.parse(world.cli.stdout) as T;
  } catch {
    throw new Error(`"${world.cli.command}" did not print JSON:\n${output(world)}`);
  }
}

/** An open release by version, without making it the current one. */
export const openReleaseFor = (world: E2EWorld, version: string) =>
  openReleaseIssue(world.suite.clients.user, world.suite.scope, version);
