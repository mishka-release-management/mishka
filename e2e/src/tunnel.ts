/**
 * An ephemeral Cloudflare quick tunnel to the App, and the App's webhook pointed at it. A quick
 * tunnel needs no account: `cloudflared` prints a random trycloudflare.com address.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { Resolver } from 'node:dns/promises';
import { request, type RequestOptions } from 'node:https';
import type { GitHubClient } from '@mishka-release/core';
import { LOCAL_URL } from './app.js';

const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
/** cloudflared prints the address before the tunnel can carry traffic; this line means it can. */
const REGISTERED = /Registered tunnel connection/i;

export interface Tunnel {
  /** `https://<random>.trycloudflare.com` */
  url: string;
  stop(): Promise<void>;
}

/** The tunnel address in `cloudflared`'s output, if it has printed one. */
export function tunnelAddress(output: string): string | undefined {
  return ADDRESS.exec(output)?.[0];
}

/** Whether cloudflared has registered a connection, so the address can carry traffic. */
export function tunnelReady(output: string): boolean {
  return REGISTERED.test(output);
}

const publicDns = new Resolver();
publicDns.setServers(['1.1.1.1', '1.0.0.1']);

/**
 * A GET that resolves the host with Cloudflare's public DNS. A quick tunnel's hostname is brand
 * new: a lookup made before it existed can be cached as "no such host" by the machine's own
 * resolver (macOS keeps such answers for a while), so a health check through the system
 * resolver can fail for minutes after the tunnel is up. GitHub resolves it on its own side.
 */
export const fetchViaPublicDns = ((input: string | URL | Request, init?: RequestInit) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const lookup: RequestOptions['lookup'] = (hostname, options, callback) => {
      publicDns.resolve4(hostname).then(
        (addresses) =>
          options.all
            ? callback(
                null,
                addresses.map((address) => ({ address, family: 4 })),
              )
            : callback(null, addresses[0]!, 4),
        (error: NodeJS.ErrnoException) => callback(error, '', 4),
      );
    };
    const req = request(
      url,
      { method: 'GET', lookup, signal: init?.signal ?? undefined },
      (res) => {
        res.resume();
        resolve(new Response(null, { status: res.statusCode ?? 502 }));
      },
    );
    req.on('error', reject);
    req.end();
  })) as typeof globalThis.fetch;

/** Tries Cloudflare's DNS first and the machine's own resolver second. */
export const tunnelFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  try {
    return await fetchViaPublicDns(input, init);
  } catch {
    return globalThis.fetch(input, init);
  }
}) as typeof globalThis.fetch;

/** A named tunnel set up in a Cloudflare account: a fixed hostname, routed to the App's port. */
export interface NamedTunnel {
  token: string;
  /** The tunnel's public base URL, such as `https://e2e.example.com`. */
  url: string;
}

/**
 * Starts `cloudflared` and resolves once it has registered a connection. With `named`, it runs
 * that tunnel by its token (passed in the environment, never on the command line); without,
 * it opens a quick tunnel, which needs no account.
 */
export async function startTunnel({
  target = LOCAL_URL,
  binary = process.env.E2E_CLOUDFLARED ?? 'cloudflared',
  timeoutMs = 60_000,
  named,
}: {
  target?: string;
  binary?: string;
  timeoutMs?: number;
  named?: NamedTunnel;
} = {}): Promise<Tunnel> {
  const args = named
    ? ['tunnel', '--no-autoupdate', 'run']
    : ['tunnel', '--no-autoupdate', '--url', target];
  const child: ChildProcess = spawn(binary, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: named ? { ...process.env, TUNNEL_TOKEN: named.token } : process.env,
  });
  let output = '';
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(`cloudflared did not register a tunnel within ${timeoutMs / 1000}s:\n${output}`),
      );
    }, timeoutMs);
    const take = (chunk: Buffer) => {
      output += chunk;
      const found = named ? named.url : tunnelAddress(output);
      if (found && tunnelReady(output)) {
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
      reject(new Error(`cloudflared exited with ${code} before the tunnel was ready:\n${output}`));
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
