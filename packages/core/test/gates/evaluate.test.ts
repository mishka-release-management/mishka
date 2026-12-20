import { describe, expect, it, vi } from 'vitest';

import {
  evaluateGates,
  renderEventComment,
  rerenderSection,
  sectionOrder,
  tickersFromEditHistory,
  type AuditEvent,
  type EvaluateGatesOptions,
  type HookResult,
  type Manifest,
  type PostedEvent,
  type TeamAnswer,
  type TickerOf,
} from '../../src/index.js';
import {
  by,
  clientFor,
  config,
  history,
  ISSUE,
  manifest,
  release,
  tick,
  ticked,
  uatSection,
  unticked,
} from './helpers.js';

const at = '2026-12-11T09:00:00Z';
const SHA = '3'.repeat(40);

/** Manifest rev 2: api moved. */
const rev2: Manifest = {
  ...manifest,
  rev: 2,
  repos: { ...manifest.repos, api: { sha: SHA, status: 'changed' } },
};

const revised: AuditEvent = {
  v: 1,
  type: 'manifest.revised',
  rev: 2,
  repos: [{ repo: 'api', old_sha: manifest.repos.api!.sha, new_sha: SHA }],
  at,
};

const passed = (gate: string, environment: string, reason: string): AuditEvent => ({
  v: 1,
  type: 'gate.passed',
  gate,
  environment,
  reason,
  at,
});

const waived: AuditEvent = {
  v: 1,
  type: 'gate.waived',
  gate: 'cr-approved',
  environment: 'prod',
  reason: 'CAB approved offline',
  at,
  actor: 'alice',
};

const hook = (status: HookResult['status'], summary = 'CR-123 approved') =>
  vi.fn(async () => ({ status, summary }));

const trust = { bot: 'mishka[bot]', owners: ['alice', 'blaise'] };

const postedBy = (author: string, ...events: AuditEvent[]): PostedEvent[] =>
  events.map((event) => ({ event, author }));

type Options = Partial<Omit<EvaluateGatesOptions, 'events'>> & {
  /** Posted by an owner, unless they already name who posted them. */
  events?: (AuditEvent | PostedEvent)[];
};

const evaluate = ({ events = [], ...options }: Options) =>
  evaluateGates({
    config,
    environment: 'uat',
    manifest,
    body: ticked,
    events: events.map((item) => ('author' in item ? item : { event: item, author: 'blaise' })),
    trust,
    tickerOf: () => 'blaise',
    runCommandGate: hook('pass'),
    at,
    ...options,
  });

async function historyOf(login: string): Promise<TickerOf> {
  const { client } = await clientFor(history(by(login, ticked), by('release-owner', unticked)));
  return tickersFromEditHistory(client, ISSUE);
}

describe('evaluateGates', () => {
  it('Sign-off gate passes', async () => {
    const { client } = await clientFor('gates/edits-one-tick');
    const tickerOf = await tickersFromEditHistory(client, ISSUE);

    expect(await evaluate({ tickerOf })).toEqual({
      gates: [
        { id: 'signoff', type: 'signoff', status: 'passed', summary: 'signed off by @blaise' },
      ],
      events: [{ ...passed('signoff', 'uat', 'signed off by @blaise'), actor: 'blaise' }],
    });
  });

  it('Sign-off by a non-approver', async () => {
    const result = await evaluate({ tickerOf: await historyOf('someone-else') });

    expect(result.gates).toEqual([
      {
        id: 'signoff',
        type: 'signoff',
        status: 'open',
        summary: 'ticked by someone-else, who is not an approver',
      },
    ]);
    expect(result.events).toEqual([
      {
        v: 1,
        type: 'signoff.ignored',
        gate: 'signoff',
        environment: 'uat',
        by: 'someone-else',
        at,
      },
    ]);
    expect(renderEventComment(result.events[0]!)).toContain('but is not an approver');

    const again = await evaluate({ tickerOf: () => 'someone-else', events: result.events });
    expect(again.events).toEqual([]);
    const other = await evaluate({ tickerOf: () => 'mallory', events: result.events });
    expect(other.events).toMatchObject([{ type: 'signoff.ignored', by: 'mallory' }]);
  });

  it('matches approvers by login alone, whatever the case', async () => {
    const approvers = (names: string[]) => ({
      environments: [{ name: 'uat', gates: [{ type: 'signoff' as const, approvers: names }] }],
    });

    const match = await evaluate({ config: approvers(['Blaise']), tickerOf: () => 'BLAISE' });
    expect(match.gates[0]!.status).toBe('passed');

    const team = await evaluate({ config: approvers(['@acme/release-managers']) });
    expect(team.gates[0]).toMatchObject({
      status: 'open',
      summary:
        'ticked by blaise, who is not an approver; ' +
        '@acme/release-managers membership could not be read: ' +
        'the org "Members: read" permission is missing',
    });
  });

  describe('team approvers', () => {
    const teamConfig = {
      environments: [
        {
          name: 'uat',
          gates: [{ type: 'signoff' as const, approvers: ['@acme/release-managers'] }],
        },
      ],
    };
    const asking = (answer: TeamAnswer) => vi.fn((): TeamAnswer => answer);

    it('Team member signs off', async () => {
      const teamMembers = asking('member');
      const result = await evaluate({ config: teamConfig, tickerOf: () => 'Dana', teamMembers });

      expect(result.gates).toEqual([
        {
          id: 'signoff',
          type: 'signoff',
          status: 'passed',
          summary: 'signed off by @Dana, of @acme/release-managers',
        },
      ]);
      expect(result.events).toMatchObject([{ type: 'gate.passed', actor: 'Dana' }]);
      expect(teamMembers).toHaveBeenCalledWith('@acme/release-managers', 'Dana');
    });

    it('does not count a sign-off by someone who is not on the team', async () => {
      const result = await evaluate({
        config: teamConfig,
        tickerOf: () => 'mallory',
        teamMembers: asking('not-member'),
      });

      expect(result.gates[0]).toMatchObject({
        status: 'open',
        summary:
          'ticked by mallory, who is not an approver; not an active member of @acme/release-managers',
      });
      expect(result.events).toMatchObject([{ type: 'signoff.ignored', by: 'mallory' }]);
    });

    it('does not count a sign-off when membership cannot be read, and says why', async () => {
      const result = await evaluate({
        config: teamConfig,
        tickerOf: () => 'dana',
        teamMembers: asking('unreadable'),
      });

      expect(result.gates[0]!.status).toBe('open');
      expect(result.gates[0]!.summary).toContain('"Members: read" permission is missing');
    });

    it('does not ask about a team when a direct approver ticked', async () => {
      const teamMembers = asking('not-member');
      const result = await evaluate({
        config: {
          environments: [
            {
              name: 'uat',
              gates: [{ type: 'signoff', approvers: ['@acme/release-managers', '@blaise'] }],
            },
          ],
        },
        teamMembers,
      });

      expect(result.gates[0]!.status).toBe('passed');
      expect(teamMembers).not.toHaveBeenCalled();
    });
  });

  it('leaves a sign-off open when the box is not ticked, or nobody can be credited', async () => {
    const tickerOf = vi.fn(() => 'blaise');
    const empty = await evaluate({ body: unticked, tickerOf });
    expect(empty).toEqual({
      gates: [{ id: 'signoff', type: 'signoff', status: 'open' }],
      events: [],
    });
    expect(tickerOf).not.toHaveBeenCalled();

    const unknown = await evaluate({ tickerOf: () => undefined });
    expect(unknown.gates[0]!.status).toBe('open');
    expect(unknown.events).toEqual([]);
  });

  it('ignores a ticked box outside its gates section', async () => {
    const line = ticked.split('\n').find((text) => text.startsWith('- [x]'))!;
    const result = await evaluate({ body: `${unticked}\n${line}\n` });
    expect(result.gates[0]!.status).toBe('open');
  });

  it('Command gate', async () => {
    const runCommandGate = hook('pass');
    const result = await evaluate({ environment: 'prod', runCommandGate });

    expect(runCommandGate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'cr-approved', run: 'check_cr.sh' }),
    );
    expect(result).toEqual({
      gates: [{ id: 'cr-approved', type: 'command', status: 'passed', summary: 'CR-123 approved' }],
      events: [passed('cr-approved', 'prod', 'CR-123 approved')],
    });
  });

  it.each(['fail', 'warn', 'manual'] as const)(
    'leaves a command gate open when its hook returns %s',
    async (status) => {
      const result = await evaluate({ environment: 'prod', runCommandGate: hook(status, 'no CR') });
      expect(result).toEqual({
        gates: [{ id: 'cr-approved', type: 'command', status: 'open', summary: 'no CR' }],
        events: [],
      });
    },
  );

  it('Waived gate', async () => {
    const runCommandGate = hook('fail');
    const result = await evaluate({
      environment: 'prod',
      events: [revised, waived],
      manifest: rev2,
      runCommandGate,
    });

    expect(result).toEqual({
      gates: [
        { id: 'cr-approved', type: 'command', status: 'waived', summary: 'CAB approved offline' },
      ],
      events: [],
    });
    expect(runCommandGate).not.toHaveBeenCalled();
  });

  it('does not carry a waiver or a pass into a new revision', async () => {
    const runCommandGate = hook('fail', 'no CR');
    const result = await evaluate({
      environment: 'prod',
      manifest: rev2,
      events: [waived, passed('cr-approved', 'prod', 'CR-123 approved'), revised],
      runCommandGate,
    });

    expect(result.gates[0]!.status).toBe('open');
    expect(runCommandGate).toHaveBeenCalledOnce();
  });

  it('believes no event when the manifest and the latest revision event disagree', async () => {
    const events = [passed('cr-approved', 'prod', 'CR-123 approved')];
    for (const options of [
      // The manifest was written, its event was not.
      { manifest: rev2, events },
      // The event is there, the manifest is older.
      { manifest, events: [revised, ...events] },
    ]) {
      const result = await evaluate({
        environment: 'prod',
        runCommandGate: hook('fail', 'no CR'),
        ...options,
      });
      expect(result.gates[0]!.status).toBe('open');
    }
  });

  it('New manifest revision resets sign-off', async () => {
    const first = await evaluate({});
    expect(first.gates[0]!.status).toBe('passed');

    const order = sectionOrder('release', release(rev2));
    const refreshed = rerenderSection(ticked, 'gates:uat', uatSection(rev2), { order, at });
    expect(refreshed.body).toContain('- [ ]');
    expect(refreshed.event).toMatchObject({
      type: 'checklist.changed',
      reset: [{ item: 'gate:uat:signoff' }],
    });

    const events = [...first.events, revised];
    // Open both before and after the body is re-rendered.
    for (const body of [ticked, refreshed.body]) {
      const result = await evaluate({ manifest: rev2, events, body });
      expect(result).toEqual({
        gates: [{ id: 'signoff', type: 'signoff', status: 'open' }],
        events: [],
      });
    }

    const signedAgain = await evaluate({ manifest: rev2, events, body: tick(refreshed.body) });
    expect(signedAgain.events).toMatchObject([{ type: 'gate.passed', gate: 'signoff' }]);
  });

  it('Passed is recorded once', async () => {
    const first = await evaluate({});
    const again = await evaluate({ events: first.events });
    expect(again.gates[0]!.status).toBe('passed');
    expect(again.events).toEqual([]);

    const runCommandGate = hook('fail');
    const command = await evaluate({
      environment: 'prod',
      events: [passed('cr-approved', 'prod', 'CR-123 approved')],
      runCommandGate,
    });
    expect(command).toEqual({
      gates: [{ id: 'cr-approved', type: 'command', status: 'passed', summary: 'CR-123 approved' }],
      events: [],
    });
    expect(runCommandGate).not.toHaveBeenCalled();
  });

  it('reopens a sign-off that is unticked after it passed', async () => {
    const first = await evaluate({});
    const result = await evaluate({ events: first.events, body: unticked });
    expect(result.gates[0]!.status).toBe('open');
  });

  const onProd = (events: PostedEvent[], options: Options = {}) =>
    evaluate({
      environment: 'prod',
      events,
      runCommandGate: hook('fail', 'no CR'),
      ...options,
    });
  const by_ = (actor: string): AuditEvent => ({ ...waived, actor });

  it('Bot waiver for a non-owner', async () => {
    const result = await onProd(postedBy('mishka[bot]', by_('mallory')));

    expect(result.gates).toEqual([
      {
        id: 'cr-approved',
        type: 'command',
        status: 'open',
        summary: 'no CR; waiver by @mallory ignored: not a release owner',
      },
    ]);
    expect(result.events).toEqual([]);
  });

  it.each([
    ['an owner', 'Alice', 'mallory'],
    ['the bot for an owner', 'Mishka[Bot]', 'ALICE'],
  ])('counts a waiver posted by %s, whatever the case', async (_, author, actor) => {
    const result = await onProd(postedBy(author, by_(actor)));

    expect(result.gates[0]).toMatchObject({ status: 'waived', summary: 'CAB approved offline' });
  });

  it('counts a later waiver by an owner after a refused one', async () => {
    const result = await onProd([
      ...postedBy('mishka[bot]', by_('mallory')),
      ...postedBy('alice', waived),
    ]);

    expect(result.gates[0]).toMatchObject({ status: 'waived', summary: 'CAB approved offline' });
  });

  it.each([
    ['another user claiming an owner as actor', 'mallory'],
    ['a lookalike of the bot', 'mishka'],
    ['a lookalike of an owner', 'alice-'],
    ['nobody', ''],
    ['a deleted account', 'ghost'],
  ])('refuses a forged waiver posted by %s', async (_, author) => {
    const result = await onProd(postedBy(author, waived));

    expect(result.gates[0]!.status).toBe('open');
    expect(result.gates[0]!.summary).toContain('ignored: not a release owner');
  });

  it('refuses a bot waiver that names no actor', async () => {
    const anonymous = { ...waived, actor: undefined };

    const result = await onProd(postedBy('mishka[bot]', anonymous));

    expect(result.gates[0]).toMatchObject({
      status: 'open',
      summary: 'no CR; waiver ignored: not a release owner',
    });
  });

  it('does not believe a forged pass, and runs the hook', async () => {
    const runCommandGate = hook('fail', 'no CR');

    const result = await onProd(postedBy('mallory', passed('cr-approved', 'prod', 'forged')), {
      runCommandGate,
    });

    expect(result.gates[0]).toMatchObject({ status: 'open', summary: 'no CR' });
    expect(runCommandGate).toHaveBeenCalledOnce();
  });

  it('is not reset, or revived, by a forged manifest revision', async () => {
    const real = postedBy('mishka[bot]', passed('cr-approved', 'prod', 'CR-123 approved'));
    const reset = await onProd([...real, ...postedBy('mallory', revised)]);
    expect(reset.gates[0]!.status).toBe('passed');

    // Without a trusted revision event, rev 2 has no events to believe.
    const revived = await onProd([...postedBy('mallory', revised), ...real], { manifest: rev2 });
    expect(revived.gates[0]!.status).toBe('open');
  });

  it('believes nobody when the trust is empty', async () => {
    const result = await onProd(postedBy('alice', waived), { trust: { owners: [] } });

    expect(result.gates[0]!.status).toBe('open');
  });
});
