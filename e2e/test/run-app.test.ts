/** One App and tunnel per run: the named tunnel option and the control the suites use. */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppRunner } from '../src/app.js';
import { ControlledApp, serveControl } from '../src/run-app.js';
import { readSettings, SettingsError } from '../src/settings.js';
import { startTunnel } from '../src/tunnel.js';

const ENV = {
  E2E_ORG: 'mishka-demo',
  E2E_GH_TOKEN: 'ghp_REDACTED',
  E2E_APP_ID: '12345',
  E2E_APP_SLUG: 'mishka-mishka-demo',
  E2E_APP_PRIVATE_KEY: 'not-a-real-key',
  E2E_WEBHOOK_SECRET: 'not-a-real-secret',
  E2E_SANDBOX_SETUP_DIR: '.',
};

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A stand-in cloudflared that prints `lines`, records its args and token, and stays up. */
async function fakeCloudflared(lines: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'e2e-cloudflared-'));
  temporary.push(dir);
  const binary = join(dir, 'cloudflared');
  await writeFile(
    binary,
    `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'call.json'))}, JSON.stringify({ args: process.argv.slice(2), token: process.env.TUNNEL_TOKEN ?? null }));
${lines.map((line) => `process.stderr.write(${JSON.stringify(`${line}\n`)});`).join('\n')}
setInterval(() => {}, 1000);
`,
  );
  await chmod(binary, 0o755);
  return {
    binary,
    call: async () =>
      JSON.parse(await readFile(join(dir, 'call.json'), 'utf8')) as {
        args: string[];
        token: string | null;
      },
  };
}

describe('Named tunnel', () => {
  it('is used when both settings are set, with the base URL taken from the webhook URL', () => {
    const settings = readSettings({
      ...ENV,
      E2E_TUNNEL_TOKEN: 'not-a-real-token',
      E2E_WEBHOOK_URL: 'https://e2e.example.com/webhooks',
    });
    expect(settings.tunnel).toEqual({ token: 'not-a-real-token', url: 'https://e2e.example.com' });
  });

  it('is not used when neither is set, so contributors get a quick tunnel', () => {
    expect(readSettings(ENV).tunnel).toBeUndefined();
  });

  it('refuses one setting without the other, and a non-https URL', () => {
    expect(() => readSettings({ ...ENV, E2E_TUNNEL_TOKEN: 'x' })).toThrow(/E2E_WEBHOOK_URL/);
    expect(() =>
      readSettings({
        ...ENV,
        E2E_TUNNEL_TOKEN: 'x',
        E2E_WEBHOOK_URL: 'http://e2e.example.com/webhooks',
      }),
    ).toThrow(SettingsError);
  });

  it('runs the tunnel by its token in the environment, never on the command line', async () => {
    const fake = await fakeCloudflared(['INF Registered tunnel connection connIndex=0']);
    const tunnel = await startTunnel({
      binary: fake.binary,
      named: { token: 'not-a-real-token', url: 'https://e2e.example.com' },
      timeoutMs: 10_000,
    });
    try {
      expect(tunnel.url).toBe('https://e2e.example.com');
      const call = await fake.call();
      expect(call.args).toEqual(['tunnel', '--no-autoupdate', 'run']);
      expect(call.token).toBe('not-a-real-token');
    } finally {
      await tunnel.stop();
    }
  });

  it('opens a quick tunnel and waits for its connection when no named tunnel is set', async () => {
    const fake = await fakeCloudflared([
      'INF |  https://mild-river-example-test.trycloudflare.com  |',
      'INF Registered tunnel connection connIndex=0',
    ]);
    const tunnel = await startTunnel({ binary: fake.binary, timeoutMs: 10_000 });
    try {
      expect(tunnel.url).toBe('https://mild-river-example-test.trycloudflare.com');
      expect((await fake.call()).args).toContain('--url');
    } finally {
      await tunnel.stop();
    }
  });
});

describe('One App for the run', () => {
  it('Restart cases: a suite stops, starts and restarts the run App through the control server', async () => {
    const calls: string[] = [];
    const app: AppRunner = {
      mode: 'process',
      owned: true,
      start: async () => void calls.push('start'),
      stop: async () => (calls.push('stop'), 0),
      restart: async () => (calls.push('restart'), 0),
      logs: async () => 'mishka-app is listening on port 3000',
    };
    const server = await serveControl(app);
    try {
      const { port } = server.address() as { port: number };
      const remote = new ControlledApp('process', `http://127.0.0.1:${port}`);
      expect(remote.owned).toBe(true);
      expect(await remote.stop()).toBe(0);
      await remote.start();
      expect(await remote.restart()).toBe(0);
      expect(await remote.logs()).toContain('listening');
      expect(calls).toEqual(['stop', 'start', 'restart']);
    } finally {
      server.close();
    }
  });

  it("reports the App's own error", async () => {
    const app = {
      mode: 'container',
      owned: true,
      start: async () => {
        throw new Error('docker: port 3000 is taken');
      },
      stop: async () => null,
      restart: async () => null,
      logs: async () => '',
    } satisfies AppRunner;
    const server = await serveControl(app);
    try {
      const { port } = server.address() as { port: number };
      await expect(
        new ControlledApp('container', `http://127.0.0.1:${port}`).start(),
      ).rejects.toThrow(/start failed: docker: port 3000 is taken/);
    } finally {
      server.close();
    }
  });
});
