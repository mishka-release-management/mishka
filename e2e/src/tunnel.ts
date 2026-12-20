/**
 * An ephemeral Cloudflare quick tunnel to the App, and the App's webhook pointed at it. A quick
 * tunnel needs no account: `cloudflared` prints a random trycloudflare.com address.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { GitHubClient } from '@mishka-release/core';
import { LOCAL_URL } from './app.js';

const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export interface Tunnel {
  /** `https://<random>.trycloudflare.com` */
  url: string;
  stop(): Promise<void>;
}

/** The tunnel address in `cloudflared`'s output, if it has printed one. */
export function tunnelAddress(output: string): string | undefined {
  return ADDRESS.exec(output)?.[0];
}

export async function startTunnel({
  target = LOCAL_URL,
  binary = process.env.E2E_CLOUDFLARED ?? 'cloudflared',
  timeoutMs = 60_000,
}: { target?: string; binary?: string; timeoutMs?: number } = {}): Promise<Tunnel> {
  const child: ChildProcess = spawn(binary, ['tunnel', '--no-autoupdate', '--url', target], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(`cloudflared printed no tunnel address within ${timeoutMs / 1000}s:\n${output}`),
      );
    }, timeoutMs);
    const take = (chunk: Buffer) => {
      output += chunk;
      const found = tunnelAddress(output);
      if (found) {
        clearTimeout(timer);
        resolve(found);
      }
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start ${binary}: ${error.message}. Is cloudflared installed?`));
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared exited with ${code} before printing an address:\n${output}`));
    });
  });
  return {
    url,
    stop: () =>
      new Promise((resolve) => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', () => resolve());
        child.kill('SIGTERM');
      }),
  };
}

/**
 * Points the App's webhook at `<url>/webhooks`. Writes only when the URL differs, and returns
 * whether it wrote.
 */
export async function pointWebhook(appClient: GitHubClient, url: string): Promise<boolean> {
  const target = `${url.replace(/\/$/, '')}/webhooks`;
  const { data } = await appClient.rest.apps.getWebhookConfigForApp();
  if (data.url === target) return false;
  // Octokit reads a `url` parameter as the request's own URL, so the body is passed as `data`.
  await appClient.rest.apps.updateWebhookConfigForApp({
    data: { url: target },
  } as unknown as Parameters<typeof appClient.rest.apps.updateWebhookConfigForApp>[0]);
  return true;
}
