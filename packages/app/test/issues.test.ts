/**
 * The issue edited handler (#55), driven through the signed webhook server against a GitHub
 * that remembers. No network beyond localhost, and no real secret.
 */
import { generateKeyPairSync } from 'node:crypto';
import type { Server } from 'node:http';
import {
  appJwtAuth,
  createGitHubClient,
  parseManifest,
  readSection,
  writeManifest,
} from '@mishka-release/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { META, META_SHA } from '../../core/test/helpers/fake-github.js';
import { openedRelease } from '../../core/test/helpers/releases.js';
import { issuesHandler } from '../src/handlers/issues.js';
import { HandlerRegistry, installationClients } from '../src/registry.js';
import { createRuntime, keyFor } from '../src/runtime.js';
import { captureLogger, deferred, settle, startServer, stopServer } from './helpers.js';
import { tarball } from './tar-fixture.js';

const BOT = 'mishka[bot]';
const INSTALLATION = 7001;
const KEY = keyFor(META, 1);

const central = (gates: string) => `
version: 1
release:
  owners: ['@octocat']
environments:
  - name: uat
    gates:
${gates}
repos:
  - { name: web, repo: acme/demo-web, source: develop, target: main }
deploy_order: [web]
`;

const BLAISE = `      - { type: signoff, id: blaise, approvers: ['@blaise'] }`;
const ONE = central(BLAISE);
const TWO = central(`${BLAISE}\n      - { type: signoff, id: po, approvers: ['@po'] }`);
const COMMAND = central(
  `${BLAISE}\n      - { type: command, id: cr-approved, run: sh ./check_cr.sh, label: CR approved }`,
);

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const servers: Server[] = [];
/** Requests held back, which must not outlive their test. */
const held: (() => void)[] = [];

afterEach(async () => {
  held.splice(0).forEach((release) => release());
  await Promise.all(servers.splice(0).map(stopServer));
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Release 1.4.0 open, and `mishka-app` serving its installation. */
async function setup(
  config = ONE,
  { handlerTimeoutMs, hook }: { handlerTimeoutMs?: number; hook?: string } = {},
) {
  const opened = await openedRelease(config);
  const { github } = opened;
  // From here on, what is written is written by the App.
  github.writer.login = BOT;

  /** Every request the App sends, as `METHOD /path`. */
  const sent: string[] = [];
  /** A request whose line matches waits for its gate. */
  const gates: { line: RegExp; open: Promise<void> }[] = [];
  const hold = (line: RegExp) => {
    const gate = deferred();
    gates.push({ line, open: gate.promise });
    held.push(gate.resolve);
    return () => {
      gates.length = 0;
      gate.resolve();
    };
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const path = decodeURIComponent(url.pathname);
    const line = `${method} ${path}`;
    sent.push(line);
    await gates.find((gate) => gate.line.test(line))?.open;
    let response: Response | undefined;
    if (path === `/app/installations/${INSTALLATION}/access_tokens`) {
      response = json(201, { token: 'ghs_REDACTED', expires_at: '2099-01-01T00:00:00Z' });
    } else if (path === '/app') {
      response = json(200, { slug: 'mishka' });
    } else if (path === '/installation/repositories') {
      const names = [META, 'acme/demo-web'];
      response = json(200, {
        total_count: names.length,
        repositories: names.map((full_name) => ({ full_name, archived: false, disabled: false })),
      });
    } else if (path === `/repos/${META}/contents/mishka.yml`) {
      const content = Buffer.from(config).toString('base64');
      response = json(200, { type: 'file', encoding: 'base64', content });
    } else if (path === `/repos/${META}/tarball/${META_SHA}`) {
      const snapshot = tarball({ 'check_cr.sh': hook! });
      response = new Response(new Uint8Array(snapshot), {
        headers: { 'content-type': 'application/x-gzip' },
      });
    }
    if (!response) return github.fetch(input, init);
    return Object.defineProperty(response, 'url', { value: String(input) });
  };

  const { logger, lines } = captureLogger();
  const credentials = { appId: '1', privateKey };
  const options = { fetch, throttle: false, logger };
  const clientFor = installationClients(credentials, options);
  const jwtClient = await createGitHubClient({ ...options, auth: appJwtAuth(credentials) });
  // Hooks are off, which is the default, unless a test gives one.
  const env = hook === undefined ? {} : { MISHKA_APP_HOOKS: 'on', PATH: process.env['PATH'] };
  const runtime = createRuntime({ clientFor, jwtClient, logger, env });
  const handlers = new HandlerRegistry().on('issues', 'edited', issuesHandler(runtime));
  const started = await startServer(undefined, {
    handlers,
    clientFor,
    logger,
    ...(handlerTimeoutMs !== undefined && { handlerTimeoutMs }),
  });
  servers.push(started.server);

  const DONE =
    /gates of \w+ |no longer open|concerns no release|: no handler|the handler for .* failed/;
  const done = () => lines.filter((line) => DONE.test(line));
  const errors = () => lines.filter((line) => line.startsWith('error:'));

  let deliveries = 0;
  interface Edit {
    sender?: string;
    changes?: object;
    repo?: string;
    number?: number;
    body?: string;
    action?: string;
  }
  /** Delivers a signed `issues` event, without waiting for what it starts. */
  async function send({
    sender = 'blaise',
    changes = { body: { from: 'before' } },
    repo = META,
    number = 1,
    body,
    action = 'edited',
  }: Edit = {}) {
    const { status } = await started.deliver({
      event: 'issues',
      id: `delivery-${(deliveries += 1)}`,
      payload: {
        action,
        changes,
        installation: { id: INSTALLATION },
        repository: { full_name: repo },
        sender: { login: sender },
        issue: { number, body: body ?? github.issues[number - 1]?.body },
      },
    });
    expect(status).toBe(202);
  }
  /** Delivers it and waits until the App is done with it. */
  async function edited(edit: Edit = {}) {
    const before = done().length;
    await send(edit);
    await vi.waitFor(() => expect(done()).toHaveLength(before + 1));
  }

  /** Ticks a sign-off box in the browser. */
  const tickBox = (gate: string, by = gate) =>
    github.edit(1, by, (body) =>
      body.replace(`- [ ] <!-- mishka:item gate:uat:${gate} `, (found) =>
        found.replace('[ ]', '[x]'),
      ),
    );

  /** Requests that change something; asking for an installation token changes nothing. */
  const changes = () =>
    sent.filter(
      (line) =>
        !line.startsWith('GET ') && !line.endsWith('/access_tokens') && line !== 'POST /graphql',
    );
  const passed = () => opened.eventsOfType('gate.passed');
  const nothingWritten = () => {
    expect(errors()).toEqual([]);
    expect(changes()).toEqual([]);
    expect(github.writes).toEqual([]);
    expect(passed()).toEqual([]);
  };

  return {
    ...opened,
    sent,
    lines,
    hold,
    send,
    edited,
    done,
    errors,
    tickBox,
    changes,
    passed,
    nothingWritten,
  };
}

describe('Gate re-evaluation', () => {
  it('Last approval ticked', async () => {
    const app = await setup(TWO);
    app.tickBox('po');
    app.tickBox('blaise');

    await app.edited();

    expect(app.errors()).toEqual([]);
    expect(app.lines).toContain(`info: ${KEY}: gates of uat passed and were recorded`);
    expect(app.passed()).toMatchObject([
      { gate: 'blaise', environment: 'uat', actor: 'blaise' },
      { gate: 'po', environment: 'uat', actor: 'po' },
    ]);
    expect(app.parent.comments.slice(-2).map(({ author }) => author)).toEqual([BOT, BOT]);
    expect(readSection(app.parent.body, 'gates:uat')).not.toContain('- [ ]');
    // Nobody asked who the App is as a user, and nothing but the issue was touched.
    expect(app.sent).not.toContain('GET /user');
    expect(app.changes().filter((line) => !line.includes(`/repos/${META}/issues/1`))).toEqual([]);
  });

  it('Edit by the bot itself', async () => {
    const app = await setup();
    app.tickBox('blaise');

    await app.edited({ sender: 'Mishka[bot]' });

    app.nothingWritten();
    // No handler ran: the release was never read.
    expect(app.sent.filter((line) => line.startsWith(`GET /repos/${META}/issues`))).toEqual([]);
  });

  it('Edit by the bot itself: recording does not set off another recording', async () => {
    const app = await setup();
    app.tickBox('blaise');
    await app.edited();
    app.sent.length = 0;

    await app.edited({ sender: BOT });

    expect(app.sent.filter((line) => line.startsWith(`GET /repos/${META}/`))).toEqual([]);
    expect(app.passed()).toHaveLength(1);
  });

  it('Gates still open', async () => {
    const app = await setup(TWO);
    app.tickBox('blaise');

    await app.edited();

    app.nothingWritten();
    expect(app.lines).toContain(`info: ${KEY}: gates of uat are not all passed`);
  });

  it('Gates already recorded', async () => {
    const app = await setup();
    app.tickBox('blaise');
    await app.edited();
    expect(app.passed()).toHaveLength(1);
    app.sent.length = 0;
    app.github.writes.length = 0;
    app.github.edit(1, 'octocat', (body) => `${body}\nA note.\n`);

    await app.edited({ sender: 'octocat' });

    expect(app.lines).toContain(`info: ${KEY}: gates of uat have nothing new to record`);
    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
    expect(app.passed()).toHaveLength(1);
  });

  it('records once when two deliveries arrive at once', async () => {
    const app = await setup();
    app.tickBox('blaise');
    const release = app.hold(/issues\/1\/comments$/);

    await app.send();
    await app.send();
    release();
    await vi.waitFor(() => expect(app.done()).toHaveLength(2));

    expect(app.errors()).toEqual([]);
    expect(app.passed()).toHaveLength(1);
  });

  it('writes nothing for a box ticked by someone who is not an approver', async () => {
    const app = await setup();
    app.tickBox('blaise', 'octocat');

    // The sender says nothing about who ticked: the edit history does.
    await app.edited({ sender: 'blaise' });

    app.nothingWritten();
  });

  it('believes GitHub, not the payload', async () => {
    const app = await setup();
    const ticked = app.parent.body.replace('- [ ]', '- [x]');

    await app.edited({ body: ticked });

    app.nothingWritten();
  });

  it('leaves a command gate open while the App runs no hooks', async () => {
    const app = await setup(COMMAND);
    app.tickBox('blaise');

    await app.edited();

    app.nothingWritten();
    expect(app.sent.filter((line) => line.includes('tarball'))).toEqual([]);
  });

  it('runs a command gate where hooks are on, and records its pass', async () => {
    const hook = `echo '{"status":"pass","summary":"CR-7 approved"}'`;
    const app = await setup(COMMAND, { hook });
    app.tickBox('blaise');

    await app.edited();

    expect(app.errors()).toEqual([]);
    expect(app.passed()).toMatchObject([
      { gate: 'blaise', actor: 'blaise' },
      { gate: 'cr-approved', actor: BOT, reason: 'CR-7 approved' },
    ]);
  });

  it('writes nothing when the box is unticked between the evaluation and the write', async () => {
    const app = await setup();
    app.tickBox('blaise');
    // The events are read for the evaluation, then again inside the guarded write.
    const release = app.hold(/issues\/1\/comments$/);
    await app.send();
    await vi.waitFor(() =>
      expect(app.sent.filter((line) => line.endsWith('issues/1/comments'))).toHaveLength(1),
    );
    app.github.edit(1, 'blaise', (body) => body.replace('- [x]', '- [ ]'));
    release();
    await vi.waitFor(() => expect(app.done()).toHaveLength(1));

    app.nothingWritten();
  });

  it('writes nothing when the manifest is revised between the evaluation and the write', async () => {
    const app = await setup();
    app.tickBox('blaise');
    const release = app.hold(/issues\/1\/comments$/);
    await app.send();
    await vi.waitFor(() =>
      expect(app.sent.filter((line) => line.endsWith('issues/1/comments'))).toHaveLength(1),
    );
    const ref = { repo: META, number: 1 };
    app.github.edit(1, 'octocat', (body) => {
      const manifest = parseManifest(body, ref)!;
      return writeManifest(body, { ...manifest, rev: 2 }, ref);
    });
    release();
    await vi.waitFor(() => expect(app.done()).toHaveLength(1));

    app.nothingWritten();
  });

  it('writes nothing after its handler has timed out', async () => {
    const app = await setup(ONE, { handlerTimeoutMs: 200 });
    app.tickBox('blaise');
    const release = app.hold(/issues\/1\/comments$/);

    await app.send();
    await vi.waitFor(() => expect(app.errors()).toHaveLength(1));
    release();
    for (let turn = 0; turn < 200; turn += 1) await settle();

    expect(app.changes()).toEqual([]);
    expect(app.github.writes).toEqual([]);
  });

  it.each([
    ['closed', 'completed'],
    ['cancelled', 'not_planned'],
  ] as const)('writes nothing for a %s release', async (_what, reason) => {
    const app = await setup();
    app.tickBox('blaise');
    app.parent.closed = reason;

    await app.edited();

    app.nothingWritten();
    expect(app.lines).toContain(
      `info: ${KEY}: the release is no longer open; no gates were recorded`,
    );
  });

  it.each<[string, Parameters<Awaited<ReturnType<typeof setup>>['send']>[0]]>([
    ['the title only', { changes: { title: { from: 'before' } } }],
    ['a body with no manifest', { body: 'Just words.' }],
    ['a repo that is no meta repo', { repo: 'acme/demo-web' }],
    ['another action', { action: 'opened' }],
  ])('runs no handler for an edit of %s', async (_what, edit) => {
    const app = await setup();
    app.tickBox('blaise');

    await app.edited(edit);

    app.nothingWritten();
    expect(app.sent.filter((line) => line.startsWith(`GET /repos/${META}/issues`))).toEqual([]);
  });
});
