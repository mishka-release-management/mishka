import { createGitHubClient, type Manifest } from '../../src/index.js';
import { renderSections } from '../../src/render/render.js';
import { buildGatesView } from '../../src/render/gates.js';
import type { CentralConfig } from '../../src/config/schema/v1.js';
import { fakeFetch, loadFixture, type Fixture } from '../helpers/fake-fetch.js';

export const ISSUE = { repo: 'mishka-demo/demo-meta', number: 42 };

export const config: Pick<CentralConfig, 'environments'> = {
  environments: [
    { name: 'uat', gates: [{ type: 'signoff', approvers: ['@blaise'] }] },
    {
      name: 'prod',
      gates: [{ type: 'command', id: 'cr-approved', run: 'check_cr.sh', label: 'CR approved' }],
    },
  ],
};

/** The manifest the fixtures were recorded against. */
export const manifest: Manifest = {
  v: 1,
  rev: 1,
  env: 'uat',
  repos: {
    api: { sha: '1'.repeat(40), status: 'changed' },
    web: { sha: '2'.repeat(40), status: 'changed' },
  },
};

export const release = (of: Manifest) => ({
  version: '1.4.0',
  releaseId: 'rel/1.4.0',
  environments: ['uat', 'prod'],
  subIssues: {},
  repos: [],
  gates: buildGatesView(config, of),
});

/** The uat gates section, as rendered for this manifest. */
export const uatSection = (of: Manifest = manifest) =>
  renderSections('release', release(of)).find(({ id }) => id === 'gates:uat')!.content;

export const issueBody = (section: string) =>
  `<!-- mishka:begin gates:uat -->\n${section}<!-- mishka:end gates:uat -->\n`;

export const unticked = issueBody(uatSection());
export const tick = (body: string) => body.replace('- [ ]', '- [x]');
export const ticked = tick(unticked);

export interface Version {
  editor: { login: string } | null;
  diff: string | null;
  deletedAt: string | null;
}

export const by = (login: string | null, diff: string | null): Version => ({
  editor: login === null ? null : { login },
  diff,
  deletedAt: null,
});

/** The history's response with these versions, newest first, on one page. */
export function history(...nodes: Version[]): Fixture {
  const fixture = loadFixture('gates/edits-one-tick');
  const pageInfo = { hasNextPage: false, endCursor: null };
  return {
    ...fixture,
    body: { data: { repository: { issue: { userContentEdits: { pageInfo, nodes } } } } },
  };
}

export async function clientFor(...fixtures: (string | Fixture)[]) {
  const fake = fakeFetch(...fixtures);
  const sent: { variables: Record<string, unknown> }[] = [];
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: (input, init) => {
      sent.push(JSON.parse(String(init?.body)) as (typeof sent)[number]);
      return fake.fetch(input, init);
    },
  });
  return { client, sent };
}
