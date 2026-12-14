/**
 * Recording gates that nobody asked about (#55), against a GitHub that remembers. No network,
 * and no hook is really run.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createGitHubClient,
  parseManifest,
  recordPassedGates,
  writeManifest,
  type Manifest,
  type RecordPassedOptions,
} from '../../src/index.js';
import { META } from '../helpers/fake-github.js';
import { CENTRAL, NOW, openedRelease } from '../helpers/releases.js';

const BOT = 'mishka[bot]';
const REF = { repo: META, number: 1 };

const passing: NonNullable<RecordPassedOptions['runHook']> = async (hook) => ({
  status: 'pass',
  summary: 'CR-1 approved',
  label: hook.label,
  durationMs: 1,
});

/** An environment that only a hook judges, so that nothing but the record check can stop it. */
const COMMAND_ONLY = CENTRAL.replace(
  / {6}- type: signoff\n {8}approvers: \['@blaise'\]\n(?= {6}- type: command)/,
  '',
);

async function setup({
  central,
  ...options
}: Parameters<typeof openedRelease>[1] & { central?: string } = {}) {
  const opened = await openedRelease(central, options);
  const { github, config } = opened;
  github.writer.login = BOT;
  const runHook = vi.fn(passing);
  const record = async (more: Partial<RecordPassedOptions> = {}) =>
    recordPassedGates(opened.client, config, await opened.release(), {
      at: NOW,
      bot: BOT,
      runHook,
      ...more,
    });
  /** A hand edit of the manifest block, by someone with write access. */
  const tamper = (change: (manifest: Manifest) => void) =>
    github.edit(1, 'mallory', (body) => {
      const manifest = parseManifest(body, REF)!;
      change(manifest);
      return writeManifest(body, manifest, REF);
    });
  const passed = () => opened.eventsOfType('gate.passed');
  return { ...opened, runHook, record, tamper, passed };
}

/** A client that calls `before` ahead of each request whose line matches. */
async function watched(app: Awaited<ReturnType<typeof setup>>, before: (line: string) => void) {
  return createGitHubClient({
    auth: { token: async () => 'ghs_REDACTED' },
    throttle: false,
    fetch: async (input, init) => {
      before(`${init?.method ?? 'GET'} ${new URL(String(input)).pathname}`);
      return app.github.fetch(input, init);
    },
  });
}

describe('recordPassedGates', () => {
  it('records every gate of the environment once, and writes nothing the second time', async () => {
    const app = await setup();
    app.tick('uat');

    await expect(app.record()).resolves.toMatchObject({ outcome: 'recorded', environment: 'uat' });

    expect(app.passed()).toMatchObject([
      { gate: 'signoff', environment: 'uat', actor: 'blaise' },
      { gate: 'cr-approved', environment: 'uat', actor: BOT, reason: 'CR-1 approved' },
    ]);
    app.github.writes.length = 0;
    app.runHook.mockClear();

    await expect(app.record()).resolves.toMatchObject({ outcome: 'none' });

    expect(app.github.writes).toEqual([]);
    expect(app.runHook).not.toHaveBeenCalled();
  });

  it('runs no hook and writes nothing while a sign-off is missing', async () => {
    const app = await setup();

    await expect(app.record()).resolves.toMatchObject({ outcome: 'open' });

    expect(app.runHook).not.toHaveBeenCalled();
    expect(app.github.writes).toEqual([]);
  });

  it('writes nothing for a tick by someone who is not an approver, not even that', async () => {
    const app = await setup();
    // An owner, but not an approver.
    app.tick('uat', 'octocat');

    await expect(app.record()).resolves.toMatchObject({ outcome: 'open' });

    expect(app.runHook).not.toHaveBeenCalled();
    expect(app.github.writes).toEqual([]);
  });

  it.each(['fail', 'manual', 'warn'] as const)(
    'writes nothing when a command gate says %s',
    async (status) => {
      const app = await setup();
      app.tick('uat');
      app.runHook.mockResolvedValue({ status, summary: 'no', label: 'CR', durationMs: 1 });

      await expect(app.record()).resolves.toMatchObject({ outcome: 'open' });

      expect(app.github.writes).toEqual([]);
    },
  );

  it.each<[string, (app: Awaited<ReturnType<typeof setup>>) => void]>([
    ['a SHA', (app) => app.tamper((m) => (m.repos['worker']!.sha = '1'.repeat(40)))],
    ['the revision', (app) => app.tamper((m) => (m.rev = 2))],
    ['a removed repo', (app) => app.tamper((m) => delete m.repos['worker'])],
    ['a status', (app) => app.tamper((m) => (m.repos['worker']!.status = 'unchanged'))],
    ['the version in the title', (app) => void (app.parent.title = 'Release 9.9.9')],
    ['an added repo', (app) => app.tamper((m) => (m.repos['x'] = m.repos['api']!))],
  ])('refuses a hand edit of %s, and runs no hook for it', async (_what, edit) => {
    const app = await setup({ central: COMMAND_ONLY });
    edit(app);

    await expect(app.record()).resolves.toMatchObject({ outcome: 'refused' });

    expect(app.runHook).not.toHaveBeenCalled();
    expect(app.github.writes).toEqual([]);
  });

  it('records a command gate on its own, of a release as its events have it', async () => {
    const app = await setup({ central: COMMAND_ONLY });

    await expect(app.record()).resolves.toMatchObject({ outcome: 'recorded' });

    expect(app.passed()).toMatchObject([{ gate: 'cr-approved', actor: BOT }]);
  });

  it('records a release with a repo that had nothing to release', async () => {
    const app = await setup({ unchanged: ['worker'] });
    app.tick('uat');

    await expect(app.record()).resolves.toMatchObject({ outcome: 'recorded' });
  });

  it('refuses a release that trusted events do not say was opened', async () => {
    const app = await setup();
    app.tick('uat');
    for (const comment of app.parent.comments) comment.author = 'mallory';

    await expect(app.record()).resolves.toMatchObject({ outcome: 'refused' });

    expect(app.github.writes).toEqual([]);
  });

  it.each(['release.closed', 'release.cancelled'] as const)(
    'refuses a release with %s on record',
    async (type) => {
      const app = await setup();
      app.tick('uat');
      app.comment(
        type === 'release.closed'
          ? { v: 1, type, version: '1.4.0', tags: [], at: NOW }
          : { v: 1, type, version: '1.4.0', reason: 'no', at: NOW },
      );

      await expect(app.record()).resolves.toMatchObject({ outcome: 'refused' });

      expect(app.github.writes).toEqual([]);
    },
  );

  it('refuses a release closed since it was loaded', async () => {
    const app = await setup();
    app.tick('uat');
    const release = await app.release();
    app.parent.closed = 'completed';

    await expect(
      recordPassedGates(app.client, app.config, release, {
        at: NOW,
        bot: BOT,
        runHook: app.runHook,
      }),
    ).resolves.toMatchObject({ outcome: 'refused' });

    expect(app.github.writes).toEqual([]);
  });

  it('refuses a manifest revised since the release was loaded', async () => {
    const app = await setup();
    app.tick('uat');
    const release = await app.release();
    app.tamper((m) => (m.rev = 2));

    await expect(
      recordPassedGates(app.client, app.config, release, {
        at: NOW,
        bot: BOT,
        runHook: app.runHook,
      }),
    ).resolves.toMatchObject({ outcome: 'refused' });

    expect(app.github.writes).toEqual([]);
  });

  it.each<[string, 'open' | 'refused', (app: Awaited<ReturnType<typeof setup>>) => void]>([
    [
      'a box unticked',
      'open',
      (app) => app.github.edit(1, 'blaise', (body) => body.replace('- [x]', '- [ ]')),
    ],
    ['the manifest revised', 'refused', (app) => app.tamper((m) => (m.rev = 2))],
  ])('records nothing after %s while a hook ran', async (_what, outcome, edit) => {
    const app = await setup();
    app.tick('uat');
    app.runHook.mockImplementation(async (hook, input) => {
      edit(app);
      return passing(hook, input);
    });

    await expect(app.record()).resolves.toMatchObject({ outcome });

    expect(app.passed()).toEqual([]);
    // The person's edit is the only one.
    expect(app.github.writes).toEqual([]);
  });

  it('writes nothing once aborted, even at the last read before the write', async () => {
    const app = await setup();
    app.tick('uat');
    const release = await app.release();
    const controller = new AbortController();
    let reads = 0;
    const client = await watched(app, (line) => {
      // The pre-check's read, the guarded change's, then the one right before the write.
      if (line === `GET /repos/${META}/issues/1` && (reads += 1) === 3) controller.abort();
    });

    await expect(
      recordPassedGates(client, app.config, release, {
        at: NOW,
        bot: BOT,
        runHook: app.runHook,
        signal: controller.signal,
      }),
    ).rejects.toThrow(/abort/i);

    expect(reads).toBe(3);
    expect(app.github.writes).toEqual([]);
  });
});
