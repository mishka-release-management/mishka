#!/usr/bin/env node
/** `mishka-app`: reads the environment and serves the App's webhooks. */
import { appJwtAuth, createGitHubClient, type Logger } from '@mishka/core';
import { issuesHandler } from './handlers/issues.js';
import { protectionHandler } from './handlers/protection.js';
import { pushHandler } from './handlers/push.js';
import { workflowRunHandler } from './handlers/workflow-run.js';
import { MAX_TIMEOUT_MS } from './deadline.js';
import { ReleaseQueue } from './queue.js';
import { DEFAULT_RECONCILE_CONCURRENCY, startReconcile } from './reconcile.js';
import { HandlerRegistry, installationClients } from './registry.js';
import { createRuntime } from './runtime.js';
import { createServer } from './server.js';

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

function reconcileConcurrency(): number {
  const value = process.env['MISHKA_RECONCILE_CONCURRENCY']?.trim();
  if (!value) return DEFAULT_RECONCILE_CONCURRENCY;
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error('MISHKA_RECONCILE_CONCURRENCY is not a whole number of at least 1.');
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
  const concurrency = reconcileConcurrency();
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
  });
  server.on('error', (error) => {
    logger.error(`The server failed: ${error.message}`);
    process.exitCode = 1;
  });
  const listenOn = port();
  server.listen(listenOn, () => {
    logger.info(`mishka-app is listening on port ${listenOn}`);
    // Only once it serves: a server that cannot listen must be able to exit.
    const stop = startReconcile({
      runtime,
      jwtClient,
      clientFor,
      queue,
      intervalMs,
      concurrency,
      logger,
    });
    server.once('close', stop);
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
