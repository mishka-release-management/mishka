/**
 * Starts the App and a tunnel to it, points the App's webhook at the tunnel, applies the
 * test-bed preconditions, and stays up until Ctrl-C: a long-running App to try things against
 * in the sandbox. With --watch, the App is rebuilt and restarted when its source or core's
 * changes; the tunnel and the webhook stay the same.
 *
 *   pnpm --filter @mishka-release/e2e up [--watch]
 */
import { spawn } from 'node:child_process';
import { watch } from 'node:fs';
import { join } from 'node:path';
import { createAppRunner, LOCAL_URL, waitHealthy } from '../src/app.js';
import { createClients } from '../src/github.js';
import { ensureBotLogin, ensureProtectionRules, guardSandbox } from '../src/sandbox.js';
import { preflight } from '../src/preflight.js';
import { loadEnvFile, readSettings, REPO_ROOT } from '../src/settings.js';
import { pointWebhook, startTunnel, tunnelFetch } from '../src/tunnel.js';

const watching = process.argv.includes('--watch');

function build(): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', ['--filter', '@mishka-release/app...', 'run', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`The build exited with ${code}`)),
    );
  });
}

loadEnvFile();
// `up` owns the App, whatever E2E_APP says for test runs that attach to it.
const settings = {
  ...readSettings(),
  appMode: process.env.E2E_APP === 'container' ? ('container' as const) : ('process' as const),
};
const clients = await createClients(settings);
await guardSandbox(clients.user, settings.org);

if (settings.appMode === 'process') await build();
// `up` resets nothing, so it does not need the sandbox tool.
await preflight({ ...process.env, E2E_APP: settings.appMode }, { sandboxTool: false });
const app = createAppRunner(settings, { echo: true });
await app.start();
const tunnel = await startTunnel(settings.tunnel ? { named: settings.tunnel } : {});
await pointWebhook(clients.app, tunnel.url);
await waitHealthy(LOCAL_URL, app);
await waitHealthy(tunnel.url, app, { fetch: tunnelFetch });
await ensureBotLogin(clients.user, settings);
await ensureProtectionRules(clients.user, settings);

console.log(`
Mishka App is up for ${settings.org}.
  Webhook URL: ${tunnel.url}/webhooks
  Tests can attach to it: E2E_APP=attach pnpm --filter @mishka-release/e2e test
  ${watching ? 'Watching packages/app/src and packages/core/src for changes.' : 'Run with --watch to restart it on code changes.'}
  Ctrl-C to stop.
`);

if (watching && settings.appMode === 'process') {
  let timer: NodeJS.Timeout | undefined;
  let busy = Promise.resolve();
  const restart = () => {
    busy = busy.then(async () => {
      try {
        await build();
        await app.restart();
        await waitHealthy(LOCAL_URL, app);
        console.log('Restarted the App with your changes.');
      } catch (error) {
        console.error(`Not restarted: ${(error as Error).message}`);
      }
    });
  };
  for (const dir of ['packages/app/src', 'packages/core/src']) {
    watch(join(REPO_ROOT, dir), { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(restart, 500);
    });
  }
}

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  console.log('\nStopping the App and the tunnel.');
  await tunnel.stop();
  await app.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
