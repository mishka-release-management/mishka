/** The App the run started: stopping it, starting it, and what it answers. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { expect } from 'vitest';
import { LOCAL_URL, waitHealthy } from '../src/app.js';
import { REPO_ROOT } from '../src/settings.js';
import { waitFor } from '../src/wait.js';
import { currentRelease } from './helpers.js';
import { step } from './registry.js';
import type { E2EWorld } from './world.js';

/** The URL GitHub delivers to: the tunnel, or the local App when attached. */
const base = (world: E2EWorld) => world.suite.publicUrl;
/** After a restart the tunnel is still up, so the App answering locally is enough. */
const backUp = (world: E2EWorld) => waitHealthy(LOCAL_URL, world.suite.app);

step('Given', 'the App is stopped', async (world) => {
  await world.suite.app.stop();
  // Whatever happens next, the next scenario needs the App back.
  world.undo(async () => {
    await world.suite.app.start();
    await backUp(world);
  });
});

step('When', 'the App starts again', async (world) => {
  await world.act();
  await world.suite.app.start();
  await backUp(world);
});

step('When', 'the App restarts straight away', async (world) => {
  await world.act();
  world.data.exitCode = await world.suite.app.restart();
  await backUp(world);
});

step('Then', 'the App exited with code {int}', (world, code: number) => {
  expect(world.data.exitCode).toBe(code);
});

step('When', "a request with no signature is posted to the App's webhook URL", async (world) => {
  await world.act();
  const response = await fetch(`${base(world)}/webhooks`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-github-event': 'ping' },
    body: '{}',
  });
  world.data.status = response.status;
});

step('Then', 'it is answered with status {int}', (world, status: number) => {
  expect(world.data.status).toBe(status);
});

interface Delivery {
  id: number;
  guid: string;
  event: string;
  status_code: number;
  redelivery: boolean;
  delivered_at: string;
}

const deliveries = (world: E2EWorld) => async (): Promise<Delivery[]> => {
  const { data } = await world.suite.clients.app.rest.apps.listWebhookDeliveries({ per_page: 50 });
  return data as Delivery[];
};

step('Given', 'the App has handled an issues delivery', async (world) => {
  const found = await waitFor(
    deliveries(world),
    (list) => list.some((d) => d.event === 'issues' && d.status_code >= 200 && d.status_code < 300),
    { what: 'a handled issues delivery', timeoutMs: world.suite.settings.waitMs },
  ).then((list) =>
    list.find((d) => d.event === 'issues' && d.status_code >= 200 && d.status_code < 300)!,
  );
  world.data.delivery = found;
  // Baseline before the redelivery.
  await currentRelease(world);
});

step('When', 'GitHub redelivers it', async (world) => {
  await world.act();
  const delivery = world.data.delivery as Delivery;
  await world.suite.clients.app.rest.apps.redeliverWebhookDelivery({ delivery_id: delivery.id });
});

step('Then', 'the redelivery is answered with a 2xx status', async (world) => {
  const delivery = world.data.delivery as Delivery;
  const again = await waitFor(
    deliveries(world),
    (list) => list.some((d) => d.guid === delivery.guid && d.redelivery && d.id !== delivery.id),
    { what: `a redelivery of ${delivery.guid}`, timeoutMs: world.suite.settings.waitMs },
  ).then((list) =>
    list.find((d) => d.guid === delivery.guid && d.redelivery && d.id !== delivery.id)!,
  );
  expect(again.status_code).toBeGreaterThanOrEqual(200);
  expect(again.status_code).toBeLessThan(300);
});

step('When', 'the App starts without MISHKA_WEBHOOK_SECRET', async (world) => {
  await world.act();
  const { settings } = world.suite;
  const env = {
    MISHKA_APP_ID: settings.app.id,
    MISHKA_PRIVATE_KEY: settings.app.privateKey,
    PORT: '3999',
  };
  const [command, args] =
    settings.appMode === 'container'
      ? [
          'docker',
          [
            'run',
            '--rm',
            '-e',
            'MISHKA_APP_ID',
            '-e',
            'MISHKA_PRIVATE_KEY',
            '-e',
            'PORT',
            settings.image,
          ],
        ]
      : [process.execPath, [join(REPO_ROOT, 'packages', 'app', 'dist', 'main.js')]];
  world.cli = await new Promise((resolve, reject) => {
    const child = spawn(command, args as string[], {
      // Only what the App needs, so that a secret set in the shell cannot leak in.
      env: { PATH: process.env.PATH ?? '', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ command: 'the App', code: code ?? 1, stdout, stderr }));
  });
});
