/** Organizations and their Actions settings. */
import type { GitHubClient } from '../github.js';
import { GitHubApiError } from '../github.js';
import type { WorkflowPermissions } from './actions-settings.js';

export interface Organization {
  login: string;
  type: string;
}

/** The organization, or undefined when no account has that name. A user account is returned too. */
export async function getOrganization(
  client: GitHubClient,
  org: string,
): Promise<Organization | undefined> {
  try {
    const { data } = await client.rest.orgs.get({ org });
    return { login: data.login, type: data.type };
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 404) return undefined;
    throw error;
  }
}

/** What workflows may do by default, across the organization. */
export async function getOrgWorkflowPermissions(
  client: GitHubClient,
  org: string,
): Promise<WorkflowPermissions> {
  const { data } = await client.rest.actions.getGithubActionsDefaultWorkflowPermissionsOrganization(
    { org },
  );
  return {
    default_workflow_permissions: data.default_workflow_permissions,
    can_approve_pull_request_reviews: data.can_approve_pull_request_reviews,
  };
}

export async function setOrgWorkflowPermissions(
  client: GitHubClient,
  org: string,
  permissions: WorkflowPermissions,
): Promise<void> {
  await client.rest.actions.setGithubActionsDefaultWorkflowPermissionsOrganization({
    org,
    ...permissions,
  });
}
