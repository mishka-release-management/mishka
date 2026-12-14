/**
 * Issues, sub-issues and comments: what the release record is made of. This adapter moves text
 * and never parses it, so callers keep their edits inside Mishka's own section markers.
 *
 * Comments can only be posted and listed. Audit comments are append-only, so there is
 * deliberately no way here to edit or delete one.
 */
import type { GitHubClient } from '../client.js';
import { GitHubApiError, GitHubConflictError } from '../errors.js';
import { repoParams } from './params.js';

export interface Issue {
  number: number;
  /** GitHub's numeric ID, which differs from the number. */
  id: number;
  title: string;
  /** Empty when the issue has no body. */
  body: string;
  /** As GitHub sent it; pass it back as the guard of `updateIssueBody`. */
  updatedAt: string;
  state: 'open' | 'closed';
  url: string;
}

export interface IssueComment {
  id: number;
  /** Login of the author. */
  author: string;
  body: string;
  createdAt: string;
  /** Differs from `createdAt` once the comment has been edited. */
  updatedAt: string;
  url: string;
}

/** `repo` is always written `owner/name`, as in `mishka.yml`. */
export interface IssueRef {
  repo: string;
  number: number;
}

const PAGE_SIZE = 100;

function issueParams({ repo, number }: IssueRef) {
  return { ...repoParams(repo), issue_number: number };
}

function toIssue(data: {
  number: number;
  // Typed as possibly a bigint; the JSON GitHub sends parses to a number.
  id: number | bigint;
  title: string;
  body?: string | null;
  updated_at: string;
  state?: string;
  html_url: string;
}): Issue {
  return {
    number: data.number,
    id: Number(data.id),
    title: data.title,
    body: data.body ?? '',
    updatedAt: data.updated_at,
    state: data.state === 'closed' ? 'closed' : 'open',
    url: data.html_url,
  };
}

function toComment(data: {
  id: number | bigint;
  user: { login: string } | null;
  body?: string | undefined;
  created_at: string;
  updated_at: string;
  html_url: string;
}): IssueComment {
  return {
    id: Number(data.id),
    // GitHub's own name for an account that no longer exists.
    author: data.user?.login ?? 'ghost',
    body: data.body ?? '',
    createdAt: data.created_at,
    updatedAt: data.updated_at,
    url: data.html_url,
  };
}

/** Always creates a new issue: a command that must be rerunnable looks for its issue first. */
export async function createIssue(
  client: GitHubClient,
  { repo, title, body, labels }: { repo: string; title: string; body: string; labels?: string[] },
): Promise<Issue> {
  const { data } = await client.rest.issues.create({
    ...repoParams(repo),
    title,
    body,
    ...(labels ? { labels } : {}),
  });
  return toIssue(data);
}

export async function getIssue(client: GitHubClient, issue: IssueRef): Promise<Issue> {
  const { data } = await client.rest.issues.get(issueParams(issue));
  return toIssue(data);
}

/**
 * Replaces the body if the issue is unchanged since the caller read it, and returns the issue's
 * `updatedAt` afterwards. A body that already matches is not sent again.
 *
 * With `expectedBody`, the body text the caller read, "unchanged" means the body still is that
 * text: a comment or label moves `updatedAt` without refusing the write, and an edit made in the
 * same second as the read is still caught. Without it, only `updatedAt` is compared.
 *
 * GitHub has no conditional write for issues, so the guard is checked by reading first: an edit
 * made between that read and the write is not detected.
 *
 * @throws GitHubConflictError when the issue changed, as judged above.
 */
export async function updateIssueBody(
  client: GitHubClient,
  {
    repo,
    number,
    body,
    guard,
    expectedBody,
    signal,
  }: IssueRef & { body: string; guard: string; expectedBody?: string; signal?: AbortSignal },
): Promise<string> {
  const current = await getIssue(client, { repo, number });
  // Checked here, after the last read, so that nothing is written once the caller has given up.
  signal?.throwIfAborted();
  const stale =
    expectedBody === undefined ? current.updatedAt !== guard : current.body !== expectedBody;
  if (stale) {
    throw new GitHubConflictError(
      `${repo}#${number} changed after it was read (read at ${guard}, ` +
        `now ${current.updatedAt}); the body was not updated`,
      { expectedUpdatedAt: guard, actualUpdatedAt: current.updatedAt },
    );
  }
  if (current.body === body) return current.updatedAt;

  const { data } = await client.rest.issues.update({ ...issueParams({ repo, number }), body });
  return data.updated_at;
}

export type CloseReason = 'completed' | 'not_planned';

/**
 * Closes the issue with the reason. One already closed with that reason is left alone, and
 * false is returned.
 */
export async function closeIssue(
  client: GitHubClient,
  { repo, number, reason }: IssueRef & { reason: CloseReason },
): Promise<boolean> {
  const params = issueParams({ repo, number });
  const { data } = await client.rest.issues.get(params);
  if (data.state === 'closed' && data.state_reason === reason) return false;
  await client.rest.issues.update({ ...params, state: 'closed', state_reason: reason });
  return true;
}

/** Every open issue that carries the label. Pull requests, which GitHub lists too, are left out. */
export async function listOpenIssues(
  client: GitHubClient,
  { repo, label }: { repo: string; label: string },
): Promise<Issue[]> {
  const data = await client.paginate(client.rest.issues.listForRepo, {
    ...repoParams(repo),
    state: 'open',
    labels: label,
    per_page: PAGE_SIZE,
  });
  return data.filter((issue) => !issue.pull_request).map(toIssue);
}

export async function listSubIssues(client: GitHubClient, parent: IssueRef): Promise<Issue[]> {
  const data = await client.paginate(client.rest.issues.listSubIssues, {
    ...issueParams(parent),
    per_page: PAGE_SIZE,
  });
  return data.map(toIssue);
}

/** Links issue `child` under issue `parent`. Linking it again does nothing. */
export async function addSubIssue(
  client: GitHubClient,
  { repo, parent, child }: { repo: string; parent: number; child: number },
): Promise<void> {
  const { id } = await getIssue(client, { repo, number: child });
  try {
    await client.rest.issues.addSubIssue({
      ...issueParams({ repo, number: parent }),
      sub_issue_id: id,
    });
  } catch (error) {
    if (!(error instanceof GitHubApiError) || error.status !== 422) throw error;
    // GitHub words "already linked here" and "linked to another parent" alike, so look.
    const linked = await listSubIssues(client, { repo, number: parent });
    if (!linked.some((issue) => issue.id === id)) throw error;
  }
}

/** Always adds a comment: a caller that must be rerunnable checks `listComments` first. */
export async function postComment(
  client: GitHubClient,
  { repo, number, body }: IssueRef & { body: string },
): Promise<IssueComment> {
  const { data } = await client.rest.issues.createComment({
    ...issueParams({ repo, number }),
    body: client.commentNote ? `${body}\n\n${client.commentNote}` : body,
  });
  return toComment(data);
}

/** Every comment on the issue, oldest first, which is the order GitHub returns them in. */
export async function listComments(client: GitHubClient, issue: IssueRef): Promise<IssueComment[]> {
  const data = await client.paginate(client.rest.issues.listComments, {
    ...issueParams(issue),
    per_page: PAGE_SIZE,
  });
  return data.map(toComment);
}
