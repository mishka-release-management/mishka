/** Starts the sandbox's deploy workflow and reads what happened to it. */
import type { GitHubClient } from '@mishka-release/core';
import { split } from './github.js';
import { waitFor } from './wait.js';

export interface DeployRun {
  id: number;
  status: string;
  conclusion: string | null;
  headSha: string;
  url: string;
}

const WORKFLOW = 'deploy.yml';

function toRun(run: {
  id: number;
  status: string | null;
  conclusion: string | null;
  head_sha: string;
  html_url: string;
}): DeployRun {
  return {
    id: run.id,
    status: run.status ?? 'unknown',
    conclusion: run.conclusion,
    headSha: run.head_sha,
    url: run.html_url,
  };
}

/**
 * Dispatches `deploy.yml` for `environment` from `ref` and returns the run it started. The run
 * is found as the newest dispatch run created after the call, on `ref`.
 */
export async function startDeploy(
  client: GitHubClient,
  repo: string,
  {
    environment,
    ref,
    fail = false,
    timeoutMs = 60_000,
  }: { environment: string; ref: string; fail?: boolean; timeoutMs?: number },
): Promise<DeployRun> {
  const since = new Date(Date.now() - 5_000).toISOString();
  const known = new Set((await listRuns(client, repo, ref, since)).map((run) => run.id));
  await client.rest.actions.createWorkflowDispatch({
    ...split(repo),
    workflow_id: WORKFLOW,
    ref,
    inputs: { environment, fail: String(fail) },
  });
  const runs = await waitFor(
    () => listRuns(client, repo, ref, since),
    (found) => found.some((run) => !known.has(run.id)),
    { what: `a ${WORKFLOW} run in ${repo} for ${environment}`, timeoutMs },
  );
  return runs.find((run) => !known.has(run.id))!;
}

async function listRuns(client: GitHubClient, repo: string, branch: string, since: string) {
  const { data } = await client.rest.actions.listWorkflowRuns({
    ...split(repo),
    workflow_id: WORKFLOW,
    event: 'workflow_dispatch',
    branch,
    created: `>=${since}`,
    per_page: 20,
  });
  return data.workflow_runs.map(toRun);
}

export async function getRun(client: GitHubClient, repo: string, id: number): Promise<DeployRun> {
  const { data } = await client.rest.actions.getWorkflowRun({ ...split(repo), run_id: id });
  return toRun(data);
}

export const waitForRun = (
  client: GitHubClient,
  repo: string,
  id: number,
  holds: (run: DeployRun) => boolean,
  what: string,
  timeoutMs: number,
) =>
  waitFor(() => getRun(client, repo, id), holds, {
    what: `run ${id} of ${repo} ${what}`,
    timeoutMs,
    intervalMs: 5000,
  });

export const finished = (run: DeployRun) => run.status === 'completed';

export interface Review {
  state: string;
  comment: string;
  environments: string[];
}

/** The answers given to the run's protection rules and reviewers: how Mishka's verdict is read. */
export async function reviewsOf(client: GitHubClient, repo: string, id: number): Promise<Review[]> {
  const { data } = await client.rest.actions.getReviewsForRun({ ...split(repo), run_id: id });
  return data.map((review) => ({
    state: review.state,
    comment: review.comment,
    environments: review.environments.map((environment) => environment.name ?? ''),
  }));
}
