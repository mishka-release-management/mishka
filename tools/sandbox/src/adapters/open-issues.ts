/** Finding and closing the open issues of a repo, for the sandbox's reset. */
import type { GitHubClient } from '../github.js';
import { repoParams } from './params.js';

/** The numbers of the open issues, with pull requests, which GitHub lists too, left out. */
export async function listOpenIssueNumbers(client: GitHubClient, repo: string): Promise<number[]> {
  const data = await client.paginate(client.rest.issues.listForRepo, {
    ...repoParams(repo),
    state: 'open',
    per_page: 100,
  });
  return data.filter((issue) => !issue.pull_request).map(({ number }) => number);
}

/** Closes the issue as not planned, without a comment. */
export async function closeIssueAsNotPlanned(
  client: GitHubClient,
  { repo, number }: { repo: string; number: number },
): Promise<void> {
  await client.rest.issues.update({
    ...repoParams(repo),
    issue_number: number,
    state: 'closed',
    state_reason: 'not_planned',
  });
}
