import { createGitHubClient, parseCentralConfig } from '@mishka-release/core';
import { describe, expect, it } from 'vitest';
import { routeFetch } from '../../core/test/helpers/route-fetch.js';
import { UsageError } from '../src/errors.js';
import { requireOwner } from '../src/trust.js';

const config = parseCentralConfig(
  JSON.stringify({
    version: 1,
    release: { owners: ['@Blaise'] },
    environments: [{ name: 'prod' }],
    repos: [{ name: 'api', repo: 'acme/api', source: 'develop', target: 'main' }],
    deploy_order: ['api'],
  }),
);

/** A client whose token belongs to `login`. */
async function tokenOf(login: string) {
  const fake = routeFetch({
    'GET /user': {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: { login },
    },
  });
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: fake.fetch,
  });
  return { client, sent: fake.sent };
}

describe('requireOwner', () => {
  it('Writer is not an owner', async () => {
    const { client, sent } = await tokenOf('mallory');

    const refused = requireOwner(client, config);

    await expect(refused).rejects.toBeInstanceOf(UsageError);
    await expect(refused).rejects.toThrow(
      '@mallory is not in release.owners in mishka.yml, so events it posts would be ignored. ' +
        'Add it there first.',
    );
    expect(sent).toEqual(['GET /user']);
  });

  it('lets an owner through, whatever the case', async () => {
    const { client } = await tokenOf('blaise');

    await expect(requireOwner(client, config)).resolves.toBe('blaise');
  });
});
