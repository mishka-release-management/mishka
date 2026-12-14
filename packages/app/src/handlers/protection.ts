/**
 * Answers a deployment protection rule (#58): a held deploy job is approved only when an open
 * release allows it. The payload says what is asked; what is allowed is read from GitHub.
 *
 * It fails closed. An answer is sent only when it is known: on an error nothing is sent, and the
 * job stays waiting.
 */
import {
  isRepoFullName,
  protectionDecision,
  protectionRecord,
  type ProtectionDecision,
} from '@mishka-release/core';
import { installationOf, type Handler, type WebhookPayload } from '../registry.js';
import type { Runtime } from '../runtime.js';

/** The queue key of a request that no open release covers, so that it is still answered. */
const NONE = 'none:';
const NO_RELEASE = 'no open release covers this deploy';
/** Which meta repo is not said: the comment is read in the service repo. */
const UNREADABLE = 'an open release that lists this repo could not be read';
/** Well within GitHub's limit on a comment. */
const MAX_COMMENT = 4000;

/**
 * The only address an answer may be asked for at: the run's protection rule on the GitHub API,
 * matched as written, so that nothing is left for URL parsing to reinterpret.
 */
const CALLBACK =
  /^https:\/\/api\.github\.com\/repos\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\/actions\/runs\/([1-9]\d{0,15})\/deployment_protection_rule$/;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** What the payload asks. A missing value is empty, which nothing approves. */
function asked(payload: WebhookPayload) {
  const fullName = text((payload['repository'] as { full_name?: unknown } | null)?.full_name);
  return {
    repo: isRepoFullName(fullName) ? fullName : '',
    environment: text(payload['environment']),
    sha: text((payload['deployment'] as { sha?: unknown } | null)?.sha),
  };
}

/** The run to answer, or undefined when the callback is not that of a run in `repo`. */
function runOf(payload: WebhookPayload, repo: string): number | undefined {
  const [, named, id] = CALLBACK.exec(text(payload['deployment_callback_url'])) ?? [];
  const run = Number(id);
  const sameRepo = repo !== '' && named?.toLowerCase() === repo.toLowerCase();
  return sameRepo && Number.isSafeInteger(run) ? run : undefined;
}

export function protectionHandler(runtime: Runtime): Handler {
  const { logger } = runtime;
  /** The releases each request concerns, from `keyOf` to `handle`. */
  const concerned = new WeakMap<WebhookPayload, { keys: string[]; skipped: boolean }>();

  /**
   * Approves only when every release that changes the repo does, and one that could not be read
   * never does. Otherwise the reasons of all. An error is thrown on, so that nothing is
   * answered.
   */
  async function decide(
    { client, payload }: Parameters<Handler['handle']>[0],
    { keys, skipped }: { keys: readonly string[]; skipped: boolean },
  ): Promise<ProtectionDecision> {
    const request = asked(payload);
    const decisions: ProtectionDecision[] = [];
    for (const key of keys) {
      const loaded = await runtime.load(client, key);
      if (!loaded) continue;
      const { config, release } = loaded;
      const bot = await runtime.botLogin();
      const record = await protectionRecord(client, config, release, { bot });
      const decision = protectionDecision(config, release, { ...request, ...record });
      if (decision.state !== 'abstained') decisions.push(decision);
    }
    if (skipped) decisions.push({ state: 'rejected', comment: UNREADABLE });

    const rejections = decisions.filter(({ state }) => state === 'rejected');
    const state = decisions.length && !rejections.length ? 'approved' : 'rejected';
    const said = state === 'approved' ? decisions : rejections;
    return { state, comment: said.map(({ comment }) => comment).join('\n\n') || NO_RELEASE };
  }

  return {
    async keyOf(_eventName, payload) {
      const installation = installationOf(payload);
      const { repo } = asked(payload);
      if (installation === undefined) return [];
      let skipped = false;
      const releases = repo
        ? await runtime.releasesFor(installation, repo, () => (skipped = true))
        : [];
      const keys = releases.map(({ key }) => key).sort();
      concerned.set(payload, { keys, skipped });
      // One key, however many releases there are, so that exactly one answer is sent.
      return [keys[0] ?? `${NONE}${repo.toLowerCase()}`];
    },

    async handle(context) {
      const { payload, signal, deliveryId } = context;
      const { repo, environment } = asked(payload);
      const run = runOf(payload, repo);
      if (run === undefined || !environment) {
        // The installation's token goes nowhere that this does not vouch for.
        logger.error(
          `Delivery ${deliveryId}: not answered, as it names no environment, ` +
            'or no callback for a run of its repository',
        );
        return;
      }

      const found = concerned.get(payload);
      // Without it a release could be missed, so nothing is answered.
      if (!found) throw new Error('keyOf did not run for this request');
      const { client } = context;
      const { state, comment } = await decide(context, found);
      // A run that took too long writes nothing.
      signal.throwIfAborted();

      const [owner = '', name = ''] = repo.split('/');
      const what = `run ${run} of ${repo}`;
      try {
        // The client's own API origin, with only the run's number taken from the callback.
        await client.rest.actions.reviewCustomGatesForRun({
          owner,
          repo: name,
          run_id: run,
          environment_name: environment,
          state,
          comment: comment.slice(0, MAX_COMMENT),
        });
      } catch (error) {
        // Not retried: the job keeps waiting, and re-running it asks again.
        logger.error(`${what}: the answer could not be sent: ${(error as Error).message}`);
        return;
      }
      logger.info(`${what}: ${state}`);
    },
  };
}
