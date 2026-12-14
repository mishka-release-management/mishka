/**
 * The deploy runs of a commit, or since a time. GitHub's runs API does not return a run's `workflow_dispatch`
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

/** A run as GitHub lists it, apart from where it deployed. */
type ListedRun = Awaited<
  ReturnType<GitHubClient['rest']['actions']['listWorkflowRuns']>
>['data']['workflow_runs'][number];

const toRun = (run: ListedRun, environment: string | undefined): WorkflowRun => ({
  id: Number(run.id),
  url: run.html_url,
  status: run.status,
  conclusion: run.conclusion,
  environment: environment ?? null,
  createdAt: run.created_at,
  updatedAt: run.updated_at,
  runStartedAt: run.run_started_at ?? null,
});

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
  return runs.map((run) => toRun(run, environments.get(Number(run.id))));
}

/**
 * Runs of one workflow created at or after `since`, an ISO 8601 time, newest first, each with
 * the commit it ran on. GitHub returns at most 1,000 runs for such a search.
 */
export async function listWorkflowRunsSince(
  client: GitHubClient,
  { repo, workflow, since }: { repo: string; workflow: string; since: string },
): Promise<(WorkflowRun & { headSha: string })[]> {
  const runs = await client.paginate(client.rest.actions.listWorkflowRuns, {
    ...repoParams(repo),
    workflow_id: workflow,
    // GitHub's search takes whole seconds.
    created: `>=${new Date(since).toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    per_page: PAGE_SIZE,
  });

  const environments = new Map<number, string>();
  // One lookup for each commit, however many runs it has.
  for (const sha of new Set(runs.map((run) => run.head_sha))) {
    for (const [run, environment] of await environmentsByRun(client, repo, sha)) {
      environments.set(run, environment);
    }
  }
  return runs.map((run) => ({
    ...toRun(run, environments.get(Number(run.id))),
    headSha: run.head_sha,
  }));
}

/** A run that is held, such as for a deployment protection rule or a reviewer. */
export interface WaitingRun {
  id: number;
  /** The commit the run is on. */
  headSha: string;
}

/** The runs of a repo whose status is `waiting`, newest first. */
export async function listWaitingRuns(client: GitHubClient, repo: string): Promise<WaitingRun[]> {
  const runs = await client.paginate(client.rest.actions.listWorkflowRunsForRepo, {
    ...repoParams(repo),
    status: 'waiting',
    per_page: PAGE_SIZE,
  });
  return runs.map((run) => ({ id: Number(run.id), headSha: run.head_sha }));
}

/** The environments a run's jobs are held for. */
export async function listPendingEnvironments(
  client: GitHubClient,
  repo: string,
  run: number,
): Promise<string[]> {
  const { data } = await client.rest.actions.getPendingDeploymentsForRun({
    ...repoParams(repo),
    run_id: run,
  });
  return data.map(({ environment }) => environment.name).filter((name) => name !== undefined);
}

/** The slugs of the Apps whose custom deployment protection rule an environment has enabled. */
export async function listCustomRuleApps(
  client: GitHubClient,
  repo: string,
  environment: string,
): Promise<string[]> {
  const { data } = await client.rest.repos.getAllDeploymentProtectionRules({
    ...repoParams(repo),
    environment_name: environment,
  });
  return (data.custom_deployment_protection_rules ?? []).flatMap((rule) =>
    rule.enabled === false || !rule.app?.slug ? [] : [rule.app.slug],
  );
}
