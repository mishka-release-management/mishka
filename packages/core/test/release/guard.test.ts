import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  IssueConflictError,
  readItems,
  readSection,
  renderEventComment,
  rerenderSection,
  UnpostedEventsError,
  updateIssueGuarded,
  type AuditEvent,
  type Issue,
} from '../../src/index.js';
import { loadFixture, type Fixture } from '../helpers/fake-fetch.js';
import { recordingFetch } from '../helpers/record-bodies.js';

const ISSUE = { repo: 'mishka-demo/demo-meta', number: 42 };
const PATH = '/repos/mishka-demo/demo-meta/issues/42';
const DAY_MS = 24 * 60 * 60 * 1000;

const auth = { token: async () => 'ghs_REDACTED' };

async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = recordingFetch(...fixtures);
  const client = await createGitHubClient({ auth, fetch: fake.fetch });
  return { client, sent: fake.sent, bodies: fake.bodies };
}

/** Runs the fake clock until the call settles; the client spaces writes a second apart. */
async function settle<T>(call: Promise<T>): Promise<T> {
  let done = false;
  const outcome = call.finally(() => {
    done = true;
  });
  outcome.catch(() => {});
  while (!done) await vi.advanceTimersByTimeAsync(500);
  return outcome;
}

const item = (id: string, fingerprint: string, text: string) =>
  `- [ ] <!-- mishka:item ${id} ${fingerprint} --> ${text}`;

/** What `refresh` will do: render a section again, keeping the ticks. */
const refresh = (webFingerprint: string) => (current: Issue) => {
  const content = [
    item('precheck:api:migrations', '0a1b2c3d4e5f', 'Migrations reviewed again'),
    item('precheck:web:flags', webFingerprint, 'Flags reviewed'),
  ].join('\n');
  const { body, event } = rerenderSection(current.body, 'prechecks', content, {
    order: ['prechecks'],
    at: '2026-12-10T14:02:00Z',
  });
  return { body, events: event ? [event] : [] };
};

const writtenItems = (sent: unknown) => {
  const { body } = sent as { body: string };
  return readItems(readSection(body, 'prechecks')!);
};

const gate = (name: string): AuditEvent => ({
  v: 1,
  type: 'gate.passed',
  gate: name,
  environment: 'staging',
  at: '2026-12-10T14:02:00Z',
});

// The throttling plugin keeps its queues for the whole process, so the fake clock only ever
// moves forward.
let clock = 1_900_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  clock += DAY_MS;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Concurrent edits', () => {
  it('Person edits during a refresh', async () => {
    const { client, sent, bodies } = await clientFor(
      'issues/get-checklist',
      // The guard's re-read shows the new tick, so the first write is refused.
      'issues/get-checklist-ticked',
      'issues/get-checklist-ticked',
      'issues/get-checklist-ticked',
      'issues/update',
    );
    const change = vi.fn(refresh('111111111111'));

    const result = await settle(updateIssueGuarded(client, ISSUE, change));

    expect(sent()).toEqual([
      `GET ${PATH}`,
      `GET ${PATH}`,
      `GET ${PATH}`,
      `GET ${PATH}`,
      `PATCH ${PATH}`,
    ]);
    expect(change).toHaveBeenCalledTimes(2);
    expect(writtenItems(bodies.at(-1)).get('precheck:api:migrations')).toMatchObject({
      checked: true,
      text: 'Migrations reviewed again',
    });
    expect(result.issue.body).toBe((bodies.at(-1) as { body: string }).body);
    expect(result.issue.body).toMatch(/^Release notes by hand\.\n/);
    expect(result.events).toEqual([]);
  });

  it('Repeated conflict', async () => {
    const { client, sent } = await clientFor(
      'issues/get-checklist',
      'issues/get-checklist-ticked',
      'issues/get-checklist-ticked',
      'issues/get-checklist',
    );

    const error = await settle(updateIssueGuarded(client, ISSUE, refresh('222222222222'))).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(IssueConflictError);
    expect(error).toMatchObject({
      exitCode: 2,
      message:
        'mishka-demo/demo-meta#42 changed twice while Mishka was updating it; ' +
        'nothing was written. Run the command again.',
    });
    // Neither the body nor an event was written.
    expect(sent()).toEqual(Array(4).fill(`GET ${PATH}`));
  });

  it('Events wait for the write', async () => {
    const { client, sent, bodies } = await clientFor(
      'issues/get-checklist',
      'issues/get-checklist-ticked',
      'issues/get-checklist-ticked',
      'issues/get-checklist-ticked',
      'issues/update',
      'issues/comment-create',
    );

    // The web flags changed, so its tick is reset and the change records that.
    const result = await settle(updateIssueGuarded(client, ISSUE, refresh('222222222222')));

    expect(sent().slice(-2)).toEqual([`PATCH ${PATH}`, `POST ${PATH}/comments`]);
    expect(sent().filter((request) => request.startsWith('POST'))).toHaveLength(1);
    expect(result.events).toMatchObject([
      { type: 'checklist.changed', reset: [{ item: 'precheck:web:flags' }] },
    ]);
    expect(bodies.at(-1)).toEqual({ body: renderEventComment(result.events[0]!) });
  });

  it('lists the events that could not be posted after the write', async () => {
    const { client, sent } = await clientFor(
      'issues/get',
      'issues/get',
      'issues/update',
      'issues/comment-create',
      { status: 502, headers: {}, body: { message: 'Server Error' } },
    );
    const events = [gate('first'), gate('second'), gate('third')];

    const error = await settle(
      updateIssueGuarded(client, ISSUE, () => ({ body: 'New body', events })),
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnpostedEventsError);
    expect(error).toMatchObject({ exitCode: 2, events: events.slice(1) });
    const { message } = error as Error;
    expect(message).toContain('mishka-demo/demo-meta#42 was updated');
    expect(message).toContain(JSON.stringify(events[1]));
    expect(message).toContain(JSON.stringify(events[2]));
    expect(message).not.toContain(JSON.stringify(events[0]));
    // Nothing is posted past the failure, so the events cannot land out of order.
    expect(sent().filter((request) => request.startsWith('POST'))).toHaveLength(2);
  });

  it('writes nothing when an event of the change is invalid', async () => {
    const { client, sent } = await clientFor('issues/get');

    await expect(
      settle(updateIssueGuarded(client, ISSUE, () => ({ body: 'New body', events: [gate('')] }))),
    ).rejects.toThrow();

    expect(sent()).toEqual([`GET ${PATH}`]);
  });

  it('does not write a body that the change leaves as it was', async () => {
    const { client, sent } = await clientFor('issues/get', 'issues/get');

    await settle(updateIssueGuarded(client, ISSUE, ({ body }: Issue) => ({ body })));

    expect(sent()).toEqual([`GET ${PATH}`, `GET ${PATH}`]);
  });
});
