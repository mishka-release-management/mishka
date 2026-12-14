/** An open release on the stateful fake GitHub, and what tests do to it. */
import {
  createGitHubClient,
  findOpenRelease,
  loadConfig,
  openRelease,
  parseEventComment,
  planRelease,
  renderEventComment,
  type AuditEvent,
} from '../../src/index.js';
import { fakeGitHub, META, type FakeGitHubOptions } from './fake-github.js';

export const NOW = '2026-12-13T12:00:00.000Z';

export const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - type: signoff
        approvers: ['@blaise']
      - type: command
        id: cr-approved
        run: check_cr.sh
        label: CR approved
  - name: staging
    gates:
      - type: signoff
        approvers: ['@blaise']
  - name: prod
repos:
  - { name: api, repo: acme/api, source: develop, target: main, deploy: { workflow: deploy.yml } }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
`;

/** Parent is issue 1; Prechecks, Deploy and Testing are 2 to 4. */
export async function openedRelease(central = CENTRAL, options: FakeGitHubOptions = {}) {
  const github = fakeGitHub(options);
  const client = await createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    fetch: github.fetch,
    throttle: false,
  });
  const { config } = await loadConfig({
    readCentral: async () => ({ text: central, file: 'mishka.yml' }),
    readRepoFile: async (repo) => {
      const text = options.repoFiles?.[repo.split('/')[1]!];
      return text === undefined ? null : { text, file: `${repo}:.mishka.yml` };
    },
  });
  const plan = await planRelease(client, config, { version: '1.4.0', now: new Date(NOW) });
  await openRelease(client, config, plan, { metaRepo: META });
  github.writes.length = 0;

  const parent = github.issues[0]!;
  const deploy = github.issues[2]!;
  const release = () => findOpenRelease(client, META);
  /** Ticks the sign-off box of an environment in the browser. */
  const tick = (environment: string, by = 'blaise') =>
    github.edit(1, by, (body) =>
      body.replace(`- [ ] <!-- mishka:item gate:${environment}:`, (line) =>
        line.replace('[ ]', '[x]'),
      ),
    );
  const events = () =>
    parent.comments.map((comment) => parseEventComment({ body: comment.body, url: '' })!);
  const eventsOfType = (type: AuditEvent['type']) => events().filter((e) => e.type === type);
  const comment = (event: AuditEvent, author = 'octocat') =>
    parent.comments.push({ author, body: renderEventComment(event) });

  return { github, client, config, parent, deploy, release, tick, events, eventsOfType, comment };
}

export type Opened = Awaited<ReturnType<typeof openedRelease>>;
