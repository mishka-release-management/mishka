/**
 * Resets the sandbox and applies the test-bed preconditions, for a clean start by hand.
 *
 *   pnpm --filter @mishka-release/e2e reset
 */
import { createClients } from '../src/github.js';
import {
  ensureBotLogin,
  ensureProtectionRules,
  guardSandbox,
  resetSandbox,
} from '../src/sandbox.js';
import { loadEnvFile, readSettings } from '../src/settings.js';

loadEnvFile();
const settings = readSettings();
const { user } = await createClients(settings);
await guardSandbox(user, settings.org);
console.log(`Resetting ${settings.org}...`);
await resetSandbox(settings);
await ensureBotLogin(user, settings);
await ensureProtectionRules(user, settings);
console.log(`${settings.org} is reset, with release.bot set and the protection rule on.`);
