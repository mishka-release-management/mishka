import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { originRepo } from '@mishka-release/core';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadFixture } from '../../core/test/helpers/fake-fetch.js';
import { forgedRoutes, metaDirectory, mishka, releaseRoutes } from './release-helpers.js';

let cwd: string;

beforeEach(async () => {
  cwd = await metaDirectory();
});

afterEach(async () => {
  await rm(cwd, { recursive: true, force: true });
});

describe('mishka status', () => {
  it('Human-readable status', async () => {
    const result = await mishka(cwd, ['status']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toBe(
      [
        'Release 1.4.0 (acme/demo-meta#42) — in prod, manifest rev 2',
        '  api     def4567  changed',
        '  worker  9ab1c2d  unchanged',
        'uat: all gates passed (1 waived)',
        'prod: 2 open gates',
        '  ✗ signoff  open  owners: @blaise, @po-handle',
        '  ✗ cr-approved  open  owners: CR approved  (not checked)',
        '',
      ].join('\n'),
    );
  });

  it('JSON output', async () => {
    const result = await mishka(cwd, ['status', '--json']);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    const schema = JSON.parse(
      readFileSync(new URL('../../../schemas/status.schema.json', import.meta.url), 'utf8'),
    ) as object;
    const validate = new Ajv2020({ formats: { uri: true } }).compile(schema);
    const report = JSON.parse(result.stdout) as object;
    expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
    expect(validate({ ...report, v: 2 })).toBe(false);
    expect(report).toMatchObject({
      v: 1,
      version: '1.4.0',
      issue: { number: 42, url: 'https://github.com/acme/demo-meta/issues/42' },
      environment: 'prod',
      rev: 2,
    });
  });

  it('is unchanged by a forged event, and warns about it', async () => {
    const real = await mishka(cwd, ['status']);

    const forged = await mishka(cwd, ['status'], forgedRoutes());

    expect(forged.stdout).toBe(real.stdout);
    expect(forged.stderr).toContain('Ignored an audit event posted by @mallory');
  });

  it('CLI uses the current repo', async () => {
    const meta = 'acme/team-x-ship-train';
    execFileSync('git', ['init', '--quiet'], { cwd });
    execFileSync('git', ['remote', 'add', 'origin', `git@github.com:${meta}.git`], { cwd });

    const routes = releaseRoutes('release/open-one', meta);
    const result = await mishka(cwd, ['status'], routes, originRepo);

    expect(result).toMatchObject({ code: 0, stderr: '' });
    expect(result.stdout).toContain(`Release 1.4.0 (${meta}#42)`);
  });

  it('No open release', async () => {
    const result = await mishka(cwd, ['status'], releaseRoutes('release/open-none'));

    expect(result).toMatchObject({ code: 1, stdout: '' });
    expect(result.stderr).toBe('No release is open in acme/demo-meta\n');
  });

  it('shows the release --version names when two are open', async () => {
    const routes = releaseRoutes('release/open-two');

    const unnamed = await mishka(cwd, ['status'], routes);
    const named = await mishka(cwd, ['status', '--version', '1.4.0'], routes);

    expect(unnamed.code).toBe(1);
    expect(unnamed.stderr).toContain('1.5.0 (#57)');
    expect(named).toMatchObject({ code: 0, stderr: '' });
    expect(named.stdout).toContain('Release 1.4.0');
  });

  it('prints no terminal control characters from issue or comment text', async () => {
    const comments = loadFixture('release/comments');
    const hostile = {
      ...comments,
      body: (comments.body as { body: string }[]).map((comment) => ({
        ...comment,
        body: comment.body.replace('Smoke runner is down', 'down\\u001b[2J\\u009b1m\\u202e'),
      })),
    };
    const routes = {
      ...releaseRoutes(),
      'GET /repos/acme/demo-meta/issues/42/comments': hostile,
    };

    const text = await mishka(cwd, ['log', '--type', 'gate.waived'], routes);
    const json = await mishka(cwd, ['status', '--json'], routes);

    // eslint-disable-next-line no-control-regex
    const unprintable = /[\u001b\u009b‮]/;
    expect(text.stdout).toContain('down[2J1m');
    expect(text.stdout).not.toMatch(unprintable);
    expect(json.stdout).not.toMatch(unprintable);
    // The JSON still holds the text as it was written.
    expect(json.stdout).toContain('down\\u001b[2J\\u009b1m\\u202e');
  });
});
