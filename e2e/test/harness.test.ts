/** The harness's own behaviour, with recorded fixtures and fake clocks: no network. */
import { describe, expect, it } from 'vitest';
import { waitHealthy } from '../src/app.js';
import { setBox } from '../src/release.js';
import { guardSandbox, SandboxGuardError } from '../src/sandbox.js';
import { readSettings, SettingsError } from '../src/settings.js';
import { pointWebhook, tunnelAddress, tunnelReady } from '../src/tunnel.js';
import { staysTrue, UnexpectedChangeError, waitFor, WaitTimeoutError } from '../src/wait.js';
import { skipReason } from '../steps/world.js';
import { fakeClient, fakeClock, fakeFetch, fixture } from './fake.js';
import { readFileSync } from 'node:fs';

const FULL = {
  E2E_ORG: 'mishka-demo',
  E2E_GH_TOKEN: 'ghp_REDACTED',
  E2E_APP_ID: '12345',
  E2E_APP_SLUG: 'mishka-mishka-demo',
  E2E_APP_PRIVATE_KEY: 'not-a-real-key',
  E2E_WEBHOOK_SECRET: 'not-a-real-secret',
  E2E_SANDBOX_SETUP_DIR: '../sandbox-setup',
};

describe('Sandbox guard', () => {
  it('No org set: stops before any network call and names the setting', () => {
    const rest: Partial<typeof FULL> = { ...FULL };
    delete rest.E2E_ORG;
    expect(() => readSettings(rest)).toThrow(SettingsError);
    expect(() => readSettings(rest)).toThrow(/E2E_ORG/);
  });

  it('Wrong org: refuses an org whose meta repo lacks the sandbox topic', async () => {
    const { fetch, calls } = fakeFetch({
      'GET /repos/acme/demo-meta/topics': fixture('topics-other.json'),
    });
    await expect(guardSandbox(await fakeClient(fetch), 'acme')).rejects.toThrow(SandboxGuardError);
    await expect(guardSandbox(await fakeClient(fetch), 'acme')).rejects.toThrow(/acme/);
    expect(calls.every((call) => call.method === 'GET')).toBe(true);
  });

  it('Wrong org: refuses an org with no meta repo', async () => {
    const { fetch } = fakeFetch({});
    await expect(guardSandbox(await fakeClient(fetch), 'acme')).rejects.toThrow(
      /no readable acme\/demo-meta/,
    );
  });

  it('accepts the sandbox org', async () => {
    const { fetch } = fakeFetch({
      'GET /repos/mishka-demo/demo-meta/topics': fixture('topics-sandbox.json'),
    });
    await expect(guardSandbox(await fakeClient(fetch), 'mishka-demo')).resolves.toBeUndefined();
  });
});

describe('Local use', () => {
  it('Missing setting: names the missing private key', () => {
    const rest: Partial<typeof FULL> = { ...FULL };
    delete rest.E2E_APP_PRIVATE_KEY;
    expect(() => readSettings(rest)).toThrow(/E2E_APP_PRIVATE_KEY/);
  });

  it('reads every setting, with defaults for the waits and the App mode', () => {
    const settings = readSettings(FULL);
    expect(settings.appMode).toBe('process');
    expect(settings.waitMs).toBe(60_000);
    expect(settings.secondToken).toBeUndefined();
    expect(settings.sandboxSetupDir).toMatch(/sandbox-setup$/);
  });

  it('refuses an unknown App mode and a bad wait', () => {
    expect(() => readSettings({ ...FULL, E2E_APP: 'fly' })).toThrow(/E2E_APP/);
    expect(() => readSettings({ ...FULL, E2E_WAIT_SECONDS: 'soon' })).toThrow(/E2E_WAIT_SECONDS/);
  });
});

describe('Waits with timeouts', () => {
  it('Effect arrives: passes as soon as the condition holds', async () => {
    const clock = fakeClock();
    let reads = 0;
    const value = await waitFor(
      async () => ++reads,
      (n) => n === 5,
      { what: 'five reads', timeoutMs: 60_000, clock },
    );
    expect(value).toBe(5);
    expect(clock.now()).toBe(8_000);
  });

  it('Effect never arrives: fails with the condition, the timeout and the last read', async () => {
    const clock = fakeClock();
    const wait = waitFor(
      async () => ({ comments: 3 }),
      () => false,
      { what: 'a gate.passed comment', timeoutMs: 60_000, clock },
    );
    await expect(wait).rejects.toThrow(WaitTimeoutError);
    await expect(
      waitFor(
        async () => ({ comments: 3 }),
        () => false,
        { what: 'a gate.passed comment', timeoutMs: 60_000, clock },
      ),
    ).rejects.toThrow(/60s waiting for a gate.passed comment\. Last read: \{"comments":3\}/);
  });

  it('Effect never arrives: reports a read that kept failing', async () => {
    const clock = fakeClock();
    const failing = async (): Promise<number> => {
      throw new Error('HTTP 502');
    };
    await expect(
      waitFor(failing, () => true, { what: 'the API', timeoutMs: 10_000, clock }),
    ).rejects.toThrow(/HTTP 502/);
  });

  it('Nothing should happen: watches the quiet period and fails at the first change', async () => {
    const clock = fakeClock();
    await expect(
      staysTrue(
        async () => 3,
        (n) => n === 3,
        { what: '3 comments', timeoutMs: 20_000, clock },
      ),
    ).resolves.toBeUndefined();
    expect(clock.now()).toBe(20_000);

    let count = 3;
    const later = fakeClock();
    const watch = staysTrue(
      async () => (later.now() >= 6_000 ? ++count : count),
      (n) => n === 3,
      {
        what: '3 comments',
        timeoutMs: 20_000,
        clock: later,
      },
    );
    await expect(watch).rejects.toThrow(UnexpectedChangeError);
    expect(later.now()).toBe(6_000);
  });
});

describe('App in the test run', () => {
  const logs = async () => 'Listening on port 3000';

  it('App reachable: waits until the health endpoint answers 200', async () => {
    let calls = 0;
    const fetch = (async () =>
      new Response('', { status: ++calls < 3 ? 502 : 200 })) as typeof globalThis.fetch;
    await expect(
      waitHealthy('https://x.trycloudflare.com', { logs }, { fetch, clock: fakeClock() }),
    ).resolves.toBeUndefined();
    expect(calls).toBe(3);
  });

  it("App never comes up: fails with the App's log", async () => {
    const fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof globalThis.fetch;
    await expect(
      waitHealthy(
        'https://x.trycloudflare.com',
        { logs: async () => 'MISHKA_WEBHOOK_SECRET is not set' },
        { fetch, clock: fakeClock(), timeoutMs: 5_000 },
      ),
    ).rejects.toThrow(/App log ---\nMISHKA_WEBHOOK_SECRET is not set/);
  });

  it('waits for cloudflared to register a connection, not just print the address', () => {
    const output = readFileSync(new URL('./fixtures/cloudflared.txt', import.meta.url), 'utf8');
    const printedOnly = output.split('\n').slice(0, 6).join('\n');
    expect(tunnelAddress(printedOnly)).toBeDefined();
    expect(tunnelReady(printedOnly)).toBe(false);
    expect(tunnelReady(output)).toBe(true);
  });

  it("reads the tunnel's address from cloudflared's output", () => {
    const output = readFileSync(new URL('./fixtures/cloudflared.txt', import.meta.url), 'utf8');
    expect(tunnelAddress(output)).toBe('https://mild-river-example-test.trycloudflare.com');
    expect(tunnelAddress('INF Requesting new quick Tunnel')).toBeUndefined();
  });

  it('Webhook points at the run: points the webhook at the tunnel, and only once', async () => {
    let url = (fixture('hook-config.json').body as { url: string }).url;
    const { fetch, calls } = fakeFetch({
      'GET /app/hook/config': () => ({
        status: 200,
        body: { ...(fixture('hook-config.json').body as object), url },
      }),
      'PATCH /app/hook/config': () => {
        url = (calls.at(-1)!.body as { url: string }).url;
        return { status: 200, body: { url } };
      },
    });
    const client = await fakeClient(fetch);
    expect(await pointWebhook(client, 'https://mild-river-example-test.trycloudflare.com')).toBe(
      true,
    );
    expect(url).toBe('https://mild-river-example-test.trycloudflare.com/webhooks');
    expect(await pointWebhook(client, 'https://mild-river-example-test.trycloudflare.com/')).toBe(
      false,
    );
    expect(calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });
});

describe('Optional and known-failing cases', () => {
  it('No second account: skips @second-account scenarios without its token', () => {
    expect(
      skipReason(['@suite-b', '@second-account'], { hasSecondAccount: false, ownsApp: true }),
    ).toMatch(/E2E_SECOND_GH_TOKEN/);
    expect(
      skipReason(['@suite-b', '@second-account'], { hasSecondAccount: true, ownsApp: true }),
    ).toBeUndefined();
  });

  it('Restart cases: skips the cases that restart the App when attached to one started by up', () => {
    expect(skipReason(['@owns-app'], { hasSecondAccount: true, ownsApp: false })).toMatch(
      /started by `up`/,
    );
    expect(skipReason(['@suite-a'], { hasSecondAccount: false, ownsApp: false })).toBeUndefined();
  });
});

describe('Ticking a box as a person does', () => {
  const body = [
    '<!-- mishka:manifest {"v":1} -->',
    '## uat',
    '- [ ] <!-- mishka:item gate:uat:signoff 0123456789ab --> Signed off by @someone',
    '- [x] <!-- mishka:item gate:prod:signoff 0123456789ab --> Signed off by @someone',
    'Text quoting <!-- mishka:item gate:uat:signoff 0123456789ab --> stays as it is',
  ].join('\n');

  it('ticks and unticks only the named box', () => {
    const ticked = setBox(body, 'gate:uat:signoff', true);
    expect(ticked.split('\n')[2]).toMatch(/^- \[x\] /);
    expect(ticked.split('\n').filter((line, i) => i !== 2)).toEqual(
      body.split('\n').filter((line, i) => i !== 2),
    );
    expect(setBox(body, 'gate:prod:signoff', false).split('\n')[3]).toMatch(/^- \[ \] /);
  });

  it('fails when no box carries the item', () => {
    expect(() => setBox(body, 'gate:staging:signoff', true)).toThrow(/gate:staging:signoff/);
  });
});
