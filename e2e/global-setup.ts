/** Runs once before any feature: stops the whole run at once if this machine is not ready. */
import { preflight } from './src/preflight.js';
import { loadEnvFile } from './src/settings.js';

export default async function setup() {
  loadEnvFile();
  await preflight();
}
