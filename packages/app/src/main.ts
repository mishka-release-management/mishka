#!/usr/bin/env node
/** `mishka-app`: reads the environment and serves the App's webhooks. */
import { appJwtAuth, createGitHubClient, type Logger } from '@mishka-release/core';
import { issuesHandler } from './handlers/issues.js';
import { protectionHandler } from './handlers/protection.js';
import { pushHandler } from './handlers/push.js';
import { workflowRunHandler } from './handlers/workflow-run.js';
import { MAX_TIMEOUT_MS } from './deadline.js';
import { ReleaseQueue } from './queue.js';
import { DEFAULT_RECONCILE_CONCURRENCY, startReconcile } from './reconcile.js';
import { HandlerRegistry, installationClients } from './registry.js';
import { createRuntime } from './runtime.js';
import { createServer, DEFAULT_MAX_CLIENT_REQUESTS } from './server.js';
import { DEFAULT_SHUTDOWN_SECONDS, installShutdown } from './shutdown.js';

const DEFAULT_PORT = 3000;
const DEFAULT_RECONCILE_MINUTES = 60;
const MS_PER_MINUTE = 60_000;

const logger: Logger = {
  debug: (message) => console.debug(message),
  info: (message) => console.info(message),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
};

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name}.`);
  return value;
}

function port(): number {
  const value = process.env['PORT']?.trim();
  if (!value) return DEFAULT_PORT;
  if (!/^\d+$/.test(value) || Number(value) > 65_535) throw new Error('PORT is not a port number.');
  return Number(value);
}

function reconcileIntervalMs(): number {
  const value = process.env['MISHKA_RECONCILE_MINUTES']?.trim();
  if (!value) return DEFAULT_RECONCILE_MINUTES * MS_PER_MINUTE;
  const ms = Number(value) * MS_PER_MINUTE;
  // A longer delay than a timer holds would fire at once.
  if (!/^[1-9]\d*$/.test(value) || ms > MAX_TIMEOUT_MS) {
    const most = Math.floor(MAX_TIMEOUT_MS / MS_PER_MINUTE);
    throw new Error(`MISHKA_RECONCILE_MINUTES is not a whole number from 1 to ${most}.`);
  }
  return ms;
}

/** The setting as a whole number from 1 to `max`, or `fallback` when it is not set. */
function count(name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = process.env[name]?.trim();
  if (!value) return fallback;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? 'of at least 1' : `from 1 to ${max}`;
    throw new Error(`${name} is not a whole number ${range}.`);
  }
  return Number(value);
}

async function main(): Promise<void> {
  const credentials = {
    appId: required('MISHKA_APP_ID'),
    privateKey: required('MISHKA_PRIVATE_KEY'),
  };
  // Fails now, rather than on the first delivery, when the ID or the key is unusable.
  const jwtClient = await createGitHubClient({ auth: appJwtAuth(credentials), logger });
  const clientFor = installationClients(credentials, { logger });
  // The hook settings come from the environment: hooks run only when MISHKA_APP_HOOKS is "on".
  const runtime = createRuntime({ clientFor, jwtClient, logger, env: process.env });

  const intervalMs = reconcileIntervalMs();
  const concurrency = count('MISHKA_RECONCILE_CONCURRENCY', DEFAULT_RECONCILE_CONCURRENCY);
  const maxClientRequests = count('MISHKA_MAX_CLIENT_REQUESTS', DEFAULT_MAX_CLIENT_REQUESTS);
  const shutdownSeconds = count(
    'MISHKA_SHUTDOWN_SECONDS',
    DEFAULT_SHUTDOWN_SECONDS,
    Math.floor(MAX_TIMEOUT_MS / 1000),
  );
  // Shared by the webhooks and the reconcile, so that one release has one order.
  const queue = new ReleaseQueue();

  const server = createServer({
    secret: required('MISHKA_WEBHOOK_SECRET'),
    // The handlers register here (#54-#58).
    handlers: new HandlerRegistry()
      .on('workflow_run', 'completed', workflowRunHandler(runtime))
      // A push has no action.
      .on('push', '*', pushHandler(runtime))
      .on('issues', 'edited', issuesHandler(runtime))
      .on('deployment_protection_rule', 'requested', protectionHandler(runtime)),
    clientFor,
    logger,
    queue,
    maxClientRequests,
  });
  let stopReconcile: (() => void) | undefined;
  let stopping = false;
  server.on('error', (error) => {
    logger.error(`The server failed: ${error.message}`);
    process.exitCode = 1;
  });
  const listenOn = port();
  installShutdown({
    server,
    queue,
    seconds: shutdownSeconds,
    logger,
    stopReconcile: () => {
      stopping = true;
      stopReconcile?.();
    },
  });
  server.listen(listenOn, () => {
    logger.info(`mishka-app is listening on port ${listenOn}`);
    // Only once it serves: a server that cannot listen must be able to exit.
    if (stopping) return;
    stopReconcile = startReconcile({
      runtime,
      jwtClient,
      clientFor,
      queue,
      intervalMs,
      concurrency,
      logger,
    });
    server.once('close', stopReconcile);
  });

  // A promise that a handler started and left behind must not take the server down.
  process.on('unhandledRejection', (reason) => {
    const name = reason instanceof Error ? reason.name : typeof reason;
    logger.error(`A rejection went unhandled: ${name}`);
  });
}

main().catch((error: unknown) => {
  // Every message thrown above names a setting, never its value.
  logger.error(error instanceof Error ? error.message : 'mishka-app did not start');
  process.exitCode = 1;
});
