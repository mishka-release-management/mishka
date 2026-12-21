/**
 * Runs once per run: checks this machine, then starts the one App and tunnel every suite
 * shares, and stops them at the end.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { createClients } from './src/github.js';
import { preflight } from './src/preflight.js';
import { startRunApp, type RunApp } from './src/run-app.js';
import { E2E_DIR, loadEnvFile } from './src/settings.js';

declare module 'vitest' {
  export interface ProvidedContext {
    runApp: RunApp;
  }
}

export default async function setup(project: TestProject) {
  loadEnvFile();
  const settings = await preflight();
  const clients = await createClients(settings);
  const run = await startRunApp(settings, clients);
  const tunnelKind = run.app.owned
    ? settings.tunnel
      ? 'named tunnel'
      : 'quick tunnel'
    : 'attached';
  console.log(`${run.timings.summary(`App up at ${run.publicUrl} (${tunnelKind}) in`)}\n`);
  project.provide('runApp', {
    publicUrl: run.publicUrl,
    ...(run.controlUrl ? { controlUrl: run.controlUrl } : {}),
  });

  return async () => {
    const reports = join(E2E_DIR, 'reports');
    await mkdir(reports, { recursive: true });
    await writeFile(join(reports, 'app.log'), await run.app.logs());
    await run.stop();
  };
}
