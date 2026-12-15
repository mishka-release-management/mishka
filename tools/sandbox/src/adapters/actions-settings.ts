/** What workflows may do by default in a repository. */
import type { GitHubClient } from '../github.js';
import { repoParams } from './params.js';

export interface WorkflowPermissions {
  default_workflow_permissions: 'read' | 'write';
  can_approve_pull_request_reviews: boolean;
}

export const WRITE_AND_APPROVE: WorkflowPermissions = {
  default_workflow_permissions: 'write',
  can_approve_pull_request_reviews: true,
};

export const sameWorkflowPermissions = (a: WorkflowPermissions, b: WorkflowPermissions) =>
  a.default_workflow_permissions === b.default_workflow_permissions &&
  a.can_approve_pull_request_reviews === b.can_approve_pull_request_reviews;

export async function getRepoWorkflowPermissions(
  client: GitHubClient,
  repo: string,
): Promise<WorkflowPermissions> {
  const { data } = await client.rest.actions.getGithubActionsDefaultWorkflowPermissionsRepository(
    repoParams(repo),
  );
  return {
    default_workflow_permissions: data.default_workflow_permissions,
    can_approve_pull_request_reviews: data.can_approve_pull_request_reviews,
  };
}

export async function setRepoWorkflowPermissions(
  client: GitHubClient,
  repo: string,
  permissions: WorkflowPermissions,
): Promise<void> {
  await client.rest.actions.setGithubActionsDefaultWorkflowPermissionsRepository({
    ...repoParams(repo),
    ...permissions,
  });
}
