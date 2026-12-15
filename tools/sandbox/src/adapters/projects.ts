/** Organization Projects (v2), which only GraphQL can reach. */
import type { GitHubClient } from '../github.js';

export interface ProjectItem {
  id: string;
  /** The GraphQL ID of the pull request or issue it shows. */
  contentId: string | undefined;
  /** `owner/name` of the repository the pull request or issue is in. */
  repo: string | undefined;
  status: string | undefined;
}

export interface Project {
  id: string;
  number: number;
  url: string;
  title: string;
  statusField: { id: string; options: { id: string; name: string }[] } | undefined;
  /** `owner/name` of each linked repository. */
  repos: string[];
  items: ProjectItem[];
}

export interface OrgProjects {
  /** The organization's GraphQL ID, to own a new Project. */
  orgId: string;
  projects: Project[];
}

interface FieldNode {
  id?: string;
  options?: { id: string; name: string }[];
}

interface ProjectNode {
  id: string;
  number: number;
  url: string;
  title: string;
  field: FieldNode | null;
  repositories?: { nodes: { nameWithOwner: string }[] };
  items?: {
    nodes: {
      id: string;
      content: { id?: string; repository?: { nameWithOwner: string } } | null;
      fieldValueByName: { name?: string } | null;
    }[];
  };
}

const PROJECT_FIELDS = `
  id
  number
  url
  title
  field(name: $statusField) {
    ... on ProjectV2SingleSelectField { id options { id name } }
  }
  repositories(first: 50) { nodes { nameWithOwner } }
  items(first: 100) {
    nodes {
      id
      content {
        ... on PullRequest { id repository { nameWithOwner } }
        ... on Issue { id repository { nameWithOwner } }
      }
      fieldValueByName(name: $statusField) {
        ... on ProjectV2ItemFieldSingleSelectValue { name }
      }
    }
  }
`;

function toProject(node: ProjectNode): Project {
  return {
    id: node.id,
    number: node.number,
    url: node.url,
    title: node.title,
    statusField: node.field?.id
      ? { id: node.field.id, options: node.field.options ?? [] }
      : undefined,
    repos: node.repositories?.nodes.map(({ nameWithOwner }) => nameWithOwner) ?? [],
    items: (node.items?.nodes ?? []).map((item) => ({
      id: item.id,
      contentId: item.content?.id,
      repo: item.content?.repository?.nameWithOwner,
      status: item.fieldValueByName?.name,
    })),
  };
}

/** The organization's open Projects with their Status field, linked repos and items. */
export async function listOrgProjects(
  client: GitHubClient,
  { org, statusField }: { org: string; statusField: string },
): Promise<OrgProjects> {
  const data = await client.graphql<{
    organization: { id: string; projectsV2: { nodes: (ProjectNode & { closed: boolean })[] } };
  }>(
    `query SandboxListProjects($org: String!, $statusField: String!) {
      organization(login: $org) {
        id
        projectsV2(first: 50) { nodes { closed ${PROJECT_FIELDS} } }
      }
    }`,
    { org, statusField },
  );
  const { id, projectsV2 } = data.organization;
  return {
    orgId: id,
    projects: projectsV2.nodes.filter(({ closed }) => !closed).map(toProject),
  };
}

export async function createOrgProject(
  client: GitHubClient,
  { orgId, title, statusField }: { orgId: string; title: string; statusField: string },
): Promise<Project> {
  const data = await client.graphql<{ createProjectV2: { projectV2: ProjectNode } }>(
    `mutation SandboxCreateProject($orgId: ID!, $title: String!, $statusField: String!) {
      createProjectV2(input: { ownerId: $orgId, title: $title }) {
        projectV2 { ${PROJECT_FIELDS} }
      }
    }`,
    { orgId, title, statusField },
  );
  return toProject(data.createProjectV2.projectV2);
}

const OPTION_COLORS = ['GRAY', 'BLUE', 'YELLOW', 'GREEN', 'PURPLE', 'ORANGE'];

/** Replaces the options of a single-select field, which gives each a new ID. */
export async function setStatusOptions(
  client: GitHubClient,
  { fieldId, names }: { fieldId: string; names: string[] },
): Promise<{ id: string; name: string }[]> {
  const data = await client.graphql<{
    updateProjectV2Field: { projectV2Field: { options: { id: string; name: string }[] } };
  }>(
    `mutation SandboxSetStatusOptions($fieldId: ID!, $options: [ProjectV2SingleSelectFieldOptionInput!]!) {
      updateProjectV2Field(input: { fieldId: $fieldId, singleSelectOptions: $options }) {
        projectV2Field { ... on ProjectV2SingleSelectField { options { id name } } }
      }
    }`,
    {
      fieldId,
      options: names.map((name, index) => ({
        name,
        description: '',
        color: OPTION_COLORS[index % OPTION_COLORS.length],
      })),
    },
  );
  return data.updateProjectV2Field.projectV2Field.options;
}

export async function linkRepoToProject(
  client: GitHubClient,
  { projectId, repoNodeId }: { projectId: string; repoNodeId: string },
): Promise<void> {
  await client.graphql(
    `mutation SandboxLinkRepo($projectId: ID!, $repoId: ID!) {
      linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repoId }) {
        repository { id }
      }
    }`,
    { projectId, repoId: repoNodeId },
  );
}

/** Adds a pull request to the Project and, when given where, sets its Status. */
export async function addToProject(
  client: GitHubClient,
  {
    projectId,
    contentId,
    status,
  }: {
    projectId: string;
    contentId: string;
    status?: { fieldId: string; optionId: string };
  },
): Promise<void> {
  const added = await client.graphql<{ addProjectV2ItemById: { item: { id: string } } }>(
    `mutation SandboxAddItem($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
        item { id }
      }
    }`,
    { projectId, contentId },
  );
  if (!status) return;
  await client.graphql(
    `mutation SandboxSetItemStatus($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(
        input: { projectId: $projectId, itemId: $itemId, fieldId: $fieldId, value: { singleSelectOptionId: $optionId } }
      ) {
        projectV2Item { id }
      }
    }`,
    {
      projectId,
      itemId: added.addProjectV2ItemById.item.id,
      fieldId: status.fieldId,
      optionId: status.optionId,
    },
  );
}

/** Takes an item off the Project. The pull request or issue it showed is untouched. */
export async function deleteProjectItem(
  client: GitHubClient,
  { projectId, itemId }: { projectId: string; itemId: string },
): Promise<void> {
  await client.graphql(
    `mutation SandboxDeleteItem($projectId: ID!, $itemId: ID!) {
      deleteProjectV2Item(input: { projectId: $projectId, itemId: $itemId }) { deletedItemId }
    }`,
    { projectId, itemId },
  );
}
