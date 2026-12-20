import { describe, expect, it } from 'vitest';
import { createGitHubClient, resolveTeamMembers } from '../../src/index.js';
import { doctorFetch } from '../helpers/doctor-routes.js';
import { config as base, manifest, ticked, unticked } from './helpers.js';

const config = {
  environments: [
    { name: 'uat', gates: [{ type: 'signoff' as const, approvers: ['@acme/release-managers'] }] },
  ],
};
const MEMBERSHIP = 'GET /orgs/acme/teams/release-managers/memberships/dana';

async function resolve(routes: Record<string, string>, body = ticked, tickedBy = 'dana') {
  const fake = doctorFetch(routes);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  const members = await resolveTeamMembers(client, {
    config,
    environment: 'uat',
    manifest,
    body,
    tickerOf: () => tickedBy,
  });
  return { members, exchanges: fake.exchanges };
}

describe('resolveTeamMembers', () => {
  it('counts an active member only', async () => {
    const active = await resolve({ [MEMBERSHIP]: 'teams/membership-active' });
    expect(active.members('@acme/release-managers', 'Dana')).toBe('member');

    const pending = await resolve({ [MEMBERSHIP]: 'teams/membership-pending' });
    expect(pending.members('@acme/release-managers', 'dana')).toBe('not-member');
  });

  it('answers not-member for a 404 and unreadable for a 403', async () => {
    const missing = await resolve({ [MEMBERSHIP]: 'teams/membership-not-found' });
    expect(missing.members('@acme/release-managers', 'dana')).toBe('not-member');

    const denied = await resolve({ [MEMBERSHIP]: 'teams/membership-forbidden' });
    expect(denied.members('@acme/release-managers', 'dana')).toBe('unreadable');
  });

  it('asks once per team and person, and not at all when nothing is ticked', async () => {
    const asked = await resolve({ [MEMBERSHIP]: 'teams/membership-active' });
    asked.members('@acme/release-managers', 'dana');
    asked.members('@acme/release-managers', 'dana');
    expect(asked.exchanges.filter(({ path }) => path.includes('/memberships/'))).toHaveLength(1);

    const idle = await resolve({}, unticked);
    expect(idle.exchanges).toEqual([]);
  });

  it('asks nothing for environments without team approvers', async () => {
    const fake = doctorFetch({});
    const client = await createGitHubClient({
      auth: { token: async () => 'ghs_REDACTED' },
      fetch: fake.fetch,
    });
    await resolveTeamMembers(client, {
      config: base,
      environment: 'uat',
      manifest,
      body: ticked,
      tickerOf: () => 'dana',
    });
    expect(fake.exchanges).toEqual([]);
  });
});
