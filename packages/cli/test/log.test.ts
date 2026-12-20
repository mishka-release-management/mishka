import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Fixture } from '../../core/test/helpers/fake-fetch.js';
import { forgedRoutes, metaDirectory, mishka } from './release-helpers.js';

let cwd: string;

beforeEach(async () => {
  cwd = await metaDirectory();
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('mishka log', () => {
  it('Event log filter', async () => {
    const result = await mishka(cwd, ['log', '--type', 'gate.waived']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toBe(
      [
        '2026-12-02T10:00:00Z  gate.waived  @blaise waived gate cr-approved in prod: Waived for the first revision only.',
        '2026-12-04T10:00:00Z  gate.waived  @po-handle waived gate smoke in uat: Smoke runner is down.',
        '',
      ].join('\n'),
    );
  });

  it('lists every event as plain text, oldest first', async () => {
    const result = await mishka(cwd, ['log']);

    expect(result.stdout.trim().split('\n')).toEqual([
      '2026-12-01T10:00:00Z  release.opened  Release 1.4.0 opened for api and worker, going through uat and prod.',
      expect.stringContaining('gate.waived'),
      '2026-12-03T10:00:00Z  manifest.revised  Manifest revision 2: api 1111111 → def4567 (compare).',
      expect.stringContaining('gate.waived'),
      '2026-12-05T10:00:00Z  gate.passed  Gate signoff passed in uat: signed off by @blaise.',
    ]);
    // The reads that check the config is reviewed come first.
    expect(result.sent.slice(3)).toEqual([
      'GET /repos/acme/demo-meta/issues',
      'GET /repos/acme/demo-meta/issues/42/comments',
    ]);
  });

  it('repeats --type and prints events as JSON', async () => {
    const result = await mishka(cwd, [
      'log',
      '--json',
      '--type',
      'gate.passed',
      '--type',
      'release.opened',
    ]);

    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject([
      { type: 'release.opened', version: '1.4.0' },
      { type: 'gate.passed', gate: 'signoff', environment: 'uat' },
    ]);
  });

  it('warns about a forged event and leaves it out', async () => {
    const result = await mishka(cwd, ['log', '--type', 'gate.waived'], forgedRoutes());

    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain('Forged');
    expect(result.stdout.trim().split('\n')).toHaveLength(2);
    expect(result.stderr).toBe(
      'Warning: Ignored an audit event posted by @mallory, who is not a release owner: ' +
        'https://github.com/acme/demo-meta/issues/42#issuecomment-999\n',
    );
  });

  it('CLI reads bot events', async () => {
    const config = await readFile(join(cwd, 'mishka.yml'), 'utf8');
    await writeFile(
      join(cwd, 'mishka.yml'),
      config.replace(/^release:\n/m, 'release:\n  bot: mallory[bot]\n'),
    );
    const routes = forgedRoutes();
    const key = 'GET /repos/acme/demo-meta/issues/42/comments';
    const forged = routes[key] as Fixture;
    const botted = (forged.body as { user: { login: string } }[]).map((comment) =>
      comment.user.login === 'mallory' ? { ...comment, user: { login: 'mallory[bot]' } } : comment,
    );
    routes[key] = { ...forged, body: botted };

    const result = await mishka(cwd, ['log', '--type', 'gate.waived'], routes);

    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Forged');
  });

  it('ignores every event when there are no release owners', async () => {
    await writeFile(
      join(cwd, 'mishka.yml'),
      'version: 1\nenvironments: [{ name: prod }]\n' +
        'repos: [{ name: api, repo: acme/api, source: develop, target: main }]\n' +
        'deploy_order: [api]\n',
    );

    const result = await mishka(cwd, ['log']);

    expect(result).toMatchObject({ code: 0, stdout: '' });
    expect(result.stderr.trim().split('\n')).toHaveLength(5);
  });

  it('refuses an unknown type before asking GitHub, and lists the valid ones', async () => {
    const result = await mishka(cwd, ['log', '--type', 'gate.waved']);

    expect(result).toMatchObject({ code: 1, stdout: '', sent: [] });
    expect(result.stderr).toContain('Unknown event type "gate.waved"');
    expect(result.stderr).toContain('gate.waived');
  });
});
