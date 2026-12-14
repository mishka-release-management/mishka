import { describe, expect, it } from 'vitest';
import {
  loadConfig,
  protectionDecision,
  type EnvironmentGates,
  type Manifest,
  type ProtectionRequest,
} from '../../src/index.js';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

const CENTRAL = `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
      - { type: signoff, approvers: ['@blaise'] }
      - { type: command, id: cr-approved, run: check_cr.sh, label: CR approved }
  - name: staging
    gates:
      - { type: signoff, approvers: ['@blaise'] }
  - name: Prod
repos:
  - { name: api, repo: acme/api, source: develop, target: main }
  - { name: worker, repo: acme/worker, source: develop, target: main }
deploy_order: [api, worker]
`;

const { config } = await loadConfig({
  readCentral: async () => ({ text: CENTRAL, file: 'mishka.yml' }),
  readRepoFile: async () => null,
});

const manifest = (env: string): Manifest => ({
  v: 1,
  rev: 2,
  env,
  repos: {
    api: { sha: SHA, status: 'changed' },
    worker: { sha: OTHER, status: 'unchanged' },
  },
});

type Status = 'passed' | 'waived' | 'open';

const gates = (uat: Status, cr: Status, staging: Status): EnvironmentGates[] => [
  {
    name: 'uat',
    gates: [
      { id: 'signoff', type: 'signoff', status: uat, owners: ['@blaise'] },
      { id: 'cr-approved', type: 'command', status: cr, owners: ['CR approved'] },
    ],
  },
  {
    name: 'staging',
    gates: [{ id: 'signoff', type: 'signoff', status: staging, owners: ['@blaise'] }],
  },
  { name: 'Prod', gates: [] },
];

const passed = gates('passed', 'passed', 'passed');
const record = (api = { sha: SHA, unchanged: false }, rev = 2) => ({
  rev,
  repos: new Map([
    ['api', api],
    ['worker', { sha: OTHER, unchanged: true }],
  ]),
});
const recorded = record();

function decide(env: string, request: Partial<ProtectionRequest> = {}, version = '1.4.0') {
  return protectionDecision(
    config,
    { version, manifest: manifest(env) },
    { repo: 'acme/api', environment: 'Prod', sha: SHA, gates: passed, recorded, ...request },
  );
}

describe('protectionDecision', () => {
  it('approves the manifest SHA for the current environment', () => {
    expect(decide('Prod')).toEqual({
      state: 'approved',
      comment: 'release 1.4.0, acme/api at aaaaaaa',
    });
  });

  it('approves an earlier environment, and the first one whatever its own gates say', () => {
    const open = gates('open', 'open', 'open');
    expect(decide('Prod', { environment: 'uat', gates: open }).state).toBe('approved');
    expect(decide('uat', { environment: 'uat', gates: [] }).state).toBe('approved');
  });

  it('matches environment names, repos and SHAs ignoring case', () => {
    const request = { environment: 'PROD', repo: 'Acme/API', sha: SHA.toUpperCase() };
    expect(decide('Prod', request).state).toBe('approved');
    expect(decide('Prod', { environment: 'Staging' }).state).toBe('approved');
  });

  it('abstains on a repo that is not in the release, or that did not change', () => {
    for (const repo of ['acme/web', 'acme/worker', '']) {
      const decision = decide('Prod', { repo, sha: OTHER });
      expect(decision.state).toBe('abstained');
      expect(decision.comment).toContain('is not part of release 1.4.0');
    }
    // Ended or not: it has no say.
    expect(decide('Prod', { repo: 'acme/worker', ended: 'cancelled' }).state).toBe('abstained');
  });

  it('rejects another SHA, or none, naming the expected one', () => {
    expect(decide('Prod', { sha: OTHER })).toEqual({
      state: 'rejected',
      comment: `expected ${SHA}, got ${OTHER}`,
    });
    expect(decide('Prod', { sha: '' }).comment).toBe(`expected ${SHA}, got no commit`);
    expect(decide('Prod', { sha: '<!-- x' }).comment).toBe(`expected ${SHA}, got no commit`);
  });

  const UNRECORDED = "the manifest in the release issue doesn't match its trusted record";
  const unrecorded = { state: 'rejected', comment: UNRECORDED };

  it('rejects a manifest that the trusted events do not record', () => {
    for (const wrong of [
      undefined,
      record(undefined, 1),
      record({ sha: OTHER, unchanged: false }),
      // The body says changed, the events don't.
      record({ sha: SHA, unchanged: true }),
      { rev: 2, repos: new Map() },
    ]) {
      expect(decide('Prod', { recorded: wrong })).toEqual(unrecorded);
    }
  });

  it('does not abstain for a manifest edited to leave a changed repo out', () => {
    const edits: Manifest['repos'][] = [
      { api: { sha: SHA, status: 'unchanged' } },
      { api: { sha: OTHER, status: 'unchanged' } },
      {},
    ];
    for (const repos of edits) {
      const decision = protectionDecision(
        config,
        { version: '1.4.0', manifest: { ...manifest('Prod'), repos } },
        { repo: 'acme/api', environment: 'Prod', sha: SHA, gates: passed, recorded },
      );
      expect(decision).toEqual(unrecorded);
    }
  });

  it('abstains on a repo added to mishka.yml after the release opened', () => {
    const decision = protectionDecision(
      config,
      { version: '1.4.0', manifest: { ...manifest('Prod'), repos: {} } },
      {
        repo: 'acme/api',
        environment: 'Prod',
        sha: SHA,
        gates: passed,
        recorded: { rev: 2, repos: new Map() },
      },
    );
    expect(decision.state).toBe('abstained');
  });

  it('rejects an unknown environment', () => {
    for (const environment of ['qa', '']) {
      expect(decide('Prod', { environment })).toEqual({
        state: 'rejected',
        comment: `mishka.yml has no environment ${environment}`,
      });
    }
  });

  it('rejects a later environment, listing the gates still open in the current one', () => {
    const decision = decide('uat', { gates: gates('passed', 'open', 'open') });

    expect(decision.state).toBe('rejected');
    expect(decision.comment).toBe(
      'release 1.4.0 is in uat; promote to Prod first\n\n' +
        'Open gates:\n- uat/cr-approved (command: CR approved)',
    );
  });

  it('rejects a later environment even when every gate has passed', () => {
    expect(decide('staging')).toEqual({
      state: 'rejected',
      comment: 'release 1.4.0 is in staging; promote to Prod first',
    });
  });

  it('rejects an environment reached on an earlier revision whose gates are open again', () => {
    const decision = decide('Prod', { gates: gates('passed', 'open', 'open') });

    expect(decision.state).toBe('rejected');
    expect(decision.comment).toContain('open gates before Prod for manifest revision 2');
    expect(decision.comment).toContain('- uat/cr-approved (command: CR approved)');
    expect(decision.comment).toContain('- staging/signoff (signoff: blaise)');
  });

  it('counts a waived gate as passed, and one the record says nothing about as open', () => {
    expect(decide('Prod', { gates: gates('waived', 'waived', 'waived') }).state).toBe('approved');
    expect(decide('Prod', { gates: [] }).state).toBe('rejected');
  });

  it('rejects a release that has ended', () => {
    for (const ended of ['closed', 'cancelled'] as const) {
      expect(decide('Prod', { ended })).toEqual({
        state: 'rejected',
        comment: `release 1.4.0 was ${ended}`,
      });
    }
  });

  it('rejects a release in an environment the config no longer lists', () => {
    expect(decide('perf').state).toBe('rejected');
  });

  it('lets nothing untrusted into the comment as markdown, mentions or links', () => {
    const hostile = '@acme/all [x](https://evil.test) <!-- `#1` ' + 'z'.repeat(500);
    const comments = [
      decide('Prod', { environment: hostile }).comment,
      decide('Prod', {}, hostile).comment,
      decide('Prod', { repo: hostile }).comment,
    ];
    for (const comment of comments) {
      expect(comment).not.toMatch(/[@[\]()<>`#:!]/);
      expect(comment.length).toBeLessThan(250);
    }
  });
});
