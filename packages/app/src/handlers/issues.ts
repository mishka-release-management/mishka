/**
 * Editing a release issue re-evaluates its gates (#55), so that the last tick is recorded at
 * once. The payload only says which release to look at: what is ticked, and by whom, is read
 * from GitHub. The bot's own edits are dropped, so that recording cannot loop.
 */
import { normalizeLogin, recordPassedGates } from '@mishka-release/core';
import { installationOf, type Handler, type WebhookPayload } from '../registry.js';
import { keyFor, parseKey, type ReleaseTask, type Runtime } from '../runtime.js';

/** What a release issue body holds; `load` reads the block itself. */
const MANIFEST_MARKER = '<!-- mishka:manifest ';

/** The issue a person's edit of a body that holds a manifest is of. */
function editedRelease(payload: WebhookPayload) {
  const { action, changes, issue, repository, sender } = payload;
  if (action !== 'edited') return undefined;
  if (!(changes as { body?: unknown } | null | undefined)?.body) return undefined;
  const { number, body } = (issue ?? {}) as { number?: unknown; body?: unknown };
  const repo = (repository as { full_name?: unknown } | null | undefined)?.full_name;
  const login = (sender as { login?: unknown } | null | undefined)?.login;
  if (typeof repo !== 'string' || typeof login !== 'string') return undefined;
  if (typeof number !== 'number' || !Number.isSafeInteger(number)) return undefined;
  if (typeof body !== 'string' || !body.includes(MANIFEST_MARKER)) return undefined;
  return { repo, number, login };
}

/**
 * Records a loaded release's passed gates as the bot, with command gates run as the App runs
 * hooks. `load` it after the last thing that could have changed it.
 */
export async function recordGatesAsBot(
  runtime: Runtime,
  { client, key, loaded, signal }: ReleaseTask,
): Promise<void> {
  const { logger } = runtime;
  const bot = await runtime.botLogin();
  signal.throwIfAborted();
  const workspace = runtime.hooks.open(client, parseKey(key).metaRepo, loaded.sha);
  try {
    const result = await recordPassedGates(client, loaded.config, loaded.release, {
      at: new Date(runtime.now()).toISOString(),
      bot,
      signal,
      runHook: workspace.runHook,
    });
    const what = `${key}: gates of ${result.environment}`;
    if (result.outcome === 'recorded') logger.info(`${what} passed and were recorded`);
    else if (result.outcome === 'refused') logger.warn(`${what} not recorded: ${result.reason}`);
    else if (result.outcome === 'open') logger.info(`${what} are not all passed`);
    else logger.info(`${what} have nothing new to record`);
  } finally {
    await workspace.close();
  }
}

export function issuesHandler(runtime: Runtime): Handler {
  const { logger } = runtime;
  return {
    async keyOf(_eventName, payload) {
      const edited = editedRelease(payload);
      const installation = installationOf(payload);
      if (!edited || installation === undefined) return [];
      if (normalizeLogin(edited.login) === normalizeLogin(await runtime.botLogin())) return [];
      const metaRepos = await (await runtime.indexFor(installation)).metaRepos();
      const wanted = edited.repo.toLowerCase();
      if (!metaRepos.some(({ repo }) => repo.toLowerCase() === wanted)) return [];
      return [keyFor(edited.repo, edited.number)];
    },

    async handle({ key, client, signal }) {
      const loaded = await runtime.load(client, key);
      if (!loaded) {
        logger.info(`${key}: the release is no longer open; no gates were recorded`);
        return;
      }
      await recordGatesAsBot(runtime, { client, key, loaded, signal });
    },
  };
}
