/**
 * Answers the deploy jobs that are still waiting on Mishka's protection rule (#148). A request
 * the webhook missed, such as during a restart, is never sent again, so reconcile asks GitHub
 * what is waiting and answers it exactly as the handler would: through `decideProtection`.
 */
import {
  listCustomRuleApps,
  listPendingEnvironments,
  listWaitingRuns,
  type GitHubClient,
} from '@mishka-release/core';
import { describeError } from './describe.js';
import {
  answerKey,
  answerRun,
  concernedReleases,
  decideProtection,
} from './handlers/protection.js';
import type { LoadedRelease, Runtime } from './runtime.js';

/** The status GitHub gives to an answer to a request that is no longer held. */
const ALREADY_ANSWERED = 422;

export interface WaitingDeploysTask {
  client: GitHubClient;
  key: string;
  loaded: LoadedRelease;
  installationId: number;
  /** Once aborted, nothing more may be written. */
  signal: AbortSignal;
}

/**
 * Answers every held deploy job of the release's repos that Mishka's rule gates. Only the
 * release that holds a repo's answer key answers it, as in the handler, so that exactly one
 * answer is sent however many releases change the repo. A job that cannot be answered is
 * logged, and left waiting for the next pass.
 */
export async function answerWaitingDeploys(
  runtime: Runtime,
  { client, key, loaded, installationId, signal }: WaitingDeploysTask,
): Promise<void> {
  const { logger } = runtime;
  const repos = [...new Set(loaded.config.repos.map(({ repo }) => repo.toLowerCase()))];
  let slug: string | undefined;
  /** Whether Mishka's rule gates an environment, asked once for each. */
  const gated = new Map<string, Promise<boolean>>();
  const isGated = async (repo: string, environment: string): Promise<boolean> => {
    const asked = `${repo}\n${environment}`;
    let known = gated.get(asked);
    if (!known) {
      known = (async () => {
        slug ??= (await runtime.botLogin()).replace(/\[bot\]$/, '').toLowerCase();
        const apps = await listCustomRuleApps(client, repo, environment);
        return apps.some((app) => app.toLowerCase() === slug);
      })();
      gated.set(asked, known);
    }
    return known;
  };

  const answerRepo = async (repo: string): Promise<void> => {
    const runs = await listWaitingRuns(client, repo);
    if (!runs.length) return;
    const concerned = await concernedReleases(runtime, installationId, repo);
    // Another release answers this repo, or none covers it.
    if (answerKey(concerned, repo) !== key) return;

    for (const run of runs) {
      signal.throwIfAborted();
      const what = `run ${run.id} of ${repo}`;
      try {
        for (const environment of await listPendingEnvironments(client, repo, run.id)) {
          if (!(await isGated(repo, environment))) continue;
          const decision = await decideProtection(
            runtime,
            client,
            { repo, environment, sha: run.headSha },
            concerned,
          );
          // A pass that took too long writes nothing.
          signal.throwIfAborted();
          try {
            if (await answerRun(client, { repo, run: run.id, environment }, decision)) {
              logger.info(`${what}: ${decision.state} (reconcile)`);
            }
          } catch (error) {
            // Answered by the webhook in the meantime: the record is the same.
            if ((error as { status?: number }).status !== ALREADY_ANSWERED) throw error;
          }
        }
      } catch (error) {
        if (signal.aborted) throw error;
        // Not retried: the job keeps waiting, and the next pass asks again.
        logger.error(`Reconcile: ${what} could not be answered: ${describeError(error)}`);
      }
    }
  };

  for (const repo of repos) {
    signal.throwIfAborted();
    try {
      await answerRepo(repo);
    } catch (error) {
      if (signal.aborted) throw error;
      // One repo that cannot be read does not leave the others waiting.
      logger.error(`Reconcile: waiting deploys of ${repo} failed: ${describeError(error)}`);
    }
  }
}
