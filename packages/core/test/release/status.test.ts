import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createGitHubClient,
  findOpenRelease,
  parseCentralConfig,
  releaseStatus,
} from '../../src/index.js';
import { routeFetch } from '../helpers/route-fetch.js';

const REPO = 'acme/demo-meta';
const config = parseCentralConfig(
  readFileSync(new URL('../fixtures/config/status/mishka.yml', import.meta.url), 'utf8'),
  'mishka.yml',
);

describe('releaseStatus', () => {
  it('reports every gate from the record, running nothing and writing nothing', async () => {
    const fake = routeFetch({
      [`GET /repos/${REPO}/issues`]: 'release/open-one',
      [`GET /repos/${REPO}/issues/42/comments`]: 'release/comments',
      'POST /graphql': 'release/edits',
    });
    const client = await createGitHubClient({
      auth: { token: async () => 'ghs_REDACTED' },
      fetch: fake.fetch,
    });

    const { status, ignored } = await releaseStatus(
      client,
      config,
      await findOpenRelease(client, REPO),
    );

    expect(ignored).toEqual([]);
    expect(status.environments).toEqual([
      {
        name: 'uat',
        current: false,
        gates: [
          {
            id: 'signoff',
            type: 'signoff',
            status: 'passed',
            summary: 'signed off by @blaise',
            owners: ['@blaise'],
          },
          {
            id: 'smoke',
            type: 'command',
            status: 'waived',
            summary: 'Smoke runner is down',
            owners: ['Smoke tests'],
          },
        ],
      },
      {
        name: 'prod',
        current: true,
        gates: [
          { id: 'signoff', type: 'signoff', status: 'open', owners: ['@blaise', '@po-handle'] },
          // The waiver in the comments is from before manifest rev 2, so it no longer counts.
          {
            id: 'cr-approved',
            type: 'command',
            status: 'open',
            summary: 'not checked',
            owners: ['CR approved'],
          },
        ],
      },
    ]);
    // The evaluator proposes a `gate.passed` for the uat sign-off; none is posted.
    expect(fake.sent.filter((request) => !request.startsWith('GET '))).toEqual(['POST /graphql']);
  });
});
