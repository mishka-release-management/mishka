/**
 * The deploy runs of a commit. GitHub's runs API does not return a run's `workflow_dispatch`
 * inputs, so a run's environment is read from the deployment its job creates when it declares
 * `environment:`. The deployment's status links back to the run.
 */
import type { GitHubClient } from '../client.js';
import { repoParams } from './params.js';

export interface WorkflowRun {
  id: number;
  url: string;
  /** Such as `queued`, `in_progress` or `completed`. */
  status: string | null;
  /** Such as `success` or `failure`; null until the run completes. */
  conclusion: string | null;
  /** Null when no deployment links to the run. */
  environment: string | null;
  createdAt: string;
  updatedAt: string;
  runStartedAt: string | null;
}

const PAGE_SIZE = 100;
const RUN_LINK = /\/actions\/runs\/(\d+)(?![^/?#])/;

function linkedRun(status: { log_url?: string; target_url?: string }): number | undefined {
  for (const url of [status.log_url, status.target_url]) {
    const id = url?.match(RUN_LINK)?.[1];
    if (id) return Number(id);
  }
  return undefined;
}

/**
 * The environment each run deployed to, from the deployments of one commit. A run that
 * deployed to several gets the one of its newest deployment.
 */
async function environmentsByRun(
  client: GitHubClient,
  repo: string,
  sha: string,
): Promise<Map<number, string>> {
  const params = repoParams(repo);
  // Newest first, as are each deployment's statuses.
  const deployments = await client.paginate(client.rest.repos.listDeployments, {
    ...params,
    sha,
    per_page: PAGE_SIZE,
  });
  const environments = new Map<number, string>();
  for (const { id, environment } of deployments) {
    const { data: statuses } = await client.rest.repos.listDeploymentStatuses({
      ...params,
      deployment_id: Number(id),
      per_page: PAGE_SIZE,
    });
    // Not only the latest status: the `inactive` one GitHub adds when a newer deployment
    // replaces this one may carry no link.
    const run = statuses.map(linkedRun).find((linked) => linked !== undefined);
    if (run !== undefined && !environments.has(run)) environments.set(run, environment);
  }
  return environments;
}

/**
 * Runs of one workflow, such as `deploy.yml`, whose head is the commit `sha` (the full
 * 40-character SHA), newest first.
 */
export async function listWorkflowRuns(
  client: GitHubClient,
  { repo, workflow, sha }: { repo: string; workflow: string; sha: string },
): Promise<WorkflowRun[]> {
  const runs = await client.paginate(client.rest.actions.listWorkflowRuns, {
    ...repoParams(repo),
    workflow_id: workflow,
    head_sha: sha,
    per_page: PAGE_SIZE,
  });
  if (runs.length === 0) return [];

  const environments = await environmentsByRun(client, repo, sha);
  return runs.map((run) => ({
    id: Number(run.id),
    url: run.html_url,
    status: run.status,
    conclusion: run.conclusion,
    environment: environments.get(Number(run.id)) ?? null,
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    runStartedAt: run.run_started_at ?? null,
  }));
}
