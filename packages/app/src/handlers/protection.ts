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
  type GitHubClient,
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
function asked(payload: WebhookPayload): ProtectionAsk {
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

/** What a request for an answer asks. A missing value is empty, which nothing approves. */
export interface ProtectionAsk {
  repo: string;
  environment: string;
  sha: string;
}

/** The releases that change a repo: their queue keys, sorted, and whether one could not be read. */
export interface ConcernedReleases {
  keys: string[];
  skipped: boolean;
}

/** The releases a request for `repo` concerns. */
export async function concernedReleases(
  runtime: Runtime,
  installation: number,
  repo: string,
): Promise<ConcernedReleases> {
  let skipped = false;
  const releases = repo
    ? await runtime.releasesFor(installation, repo, () => (skipped = true))
    : [];
  return { keys: releases.map(({ key }) => key).sort(), skipped };
}

/**
 * The one queue key under which a request is answered, however many releases it concerns, so that
 * exactly one answer is sent.
 */
export const answerKey = ({ keys }: ConcernedReleases, repo: string): string =>
  keys[0] ?? `${NONE}${repo.toLowerCase()}`;

/**
 * What to answer a request: the one decision of the webhook handler and of reconcile, so that
 * the two cannot disagree. Approves only when every release that changes the repo does, and one
 * that could not be read never does. Otherwise the reasons of all. An error is thrown on, so that
 * nothing is answered.
 */
export async function decideProtection(
  runtime: Runtime,
  client: GitHubClient,
  request: ProtectionAsk,
  { keys, skipped }: ConcernedReleases,
): Promise<ProtectionDecision> {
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

/**
 * Sends an answer to a run's protection rule, to the client's own API origin. `abstained` sends
 * nothing and returns false.
 */
export async function answerRun(
  client: GitHubClient,
  { repo, run, environment }: { repo: string; run: number; environment: string },
  { state, comment }: ProtectionDecision,
): Promise<boolean> {
  if (state === 'abstained') return false;
  const [owner = '', name = ''] = repo.split('/');
  await client.rest.actions.reviewCustomGatesForRun({
    owner,
    repo: name,
    run_id: run,
    environment_name: environment,
    state,
    comment: comment.slice(0, MAX_COMMENT),
  });
  return true;
}

export function protectionHandler(runtime: Runtime): Handler {
  const { logger } = runtime;
  /** The releases each request concerns, from `keyOf` to `handle`. */
  const concerned = new WeakMap<WebhookPayload, ConcernedReleases>();

  return {
    async keyOf(_eventName, payload) {
      const installation = installationOf(payload);
      const { repo } = asked(payload);
      if (installation === undefined) return [];
      const found = await concernedReleases(runtime, installation, repo);
      concerned.set(payload, found);
      return [answerKey(found, repo)];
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
      const decision = await decideProtection(runtime, client, asked(payload), found);
      // A run that took too long writes nothing.
      signal.throwIfAborted();

      const what = `run ${run} of ${repo}`;
      try {
        // The client's own API origin, with only the run's number taken from the callback.
        await answerRun(client, { repo, run, environment }, decision);
      } catch (error) {
        // Not retried: the job keeps waiting, and re-running it asks again.
        logger.error(`${what}: the answer could not be sent: ${(error as Error).message}`);
        return;
      }
      logger.info(`${what}: ${decision.state}`);
    },
  };
}
