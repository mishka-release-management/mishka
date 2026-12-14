#!/usr/bin/env node
/** `mishka-app`: reads the environment and serves the App's webhooks. */
import { appJwtAuth, createGitHubClient, type Logger } from '@mishka/core';
import { protectionHandler } from './handlers/protection.js';
import { pushHandler } from './handlers/push.js';
import { workflowRunHandler } from './handlers/workflow-run.js';
import { HandlerRegistry, installationClients } from './registry.js';
import { createRuntime } from './runtime.js';
import { createServer } from './server.js';

const DEFAULT_PORT = 3000;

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

  const server = createServer({
    secret: required('MISHKA_WEBHOOK_SECRET'),
    // The handlers register here (#54-#58).
    handlers: new HandlerRegistry()
      .on('workflow_run', 'completed', workflowRunHandler(runtime))
      // A push has no action.
      .on('push', '*', pushHandler(runtime))
      .on('deployment_protection_rule', 'requested', protectionHandler(runtime)),
    clientFor,
    logger,
  });
  server.on('error', (error) => {
    logger.error(`The server failed: ${error.message}`);
    process.exitCode = 1;
  });
  const listenOn = port();
  server.listen(listenOn, () => logger.info(`mishka-app is listening on port ${listenOn}`));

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
