/**
 * Reads a release the way a person checks it on GitHub, and ticks boxes the way a person does:
 * by editing the issue. Events are read with core's parser, so the harness never parses an
 * audit comment a second way.
 */
import {
  findOpenRelease,
  getIssue,
  listComments,
  listSubIssues,
  normalizeLogin,
  parseManifest,
  readEvents,
  readItems,
  type AuditEvent,
  type GitHubClient,
  type Issue,
  type IssueComment,
  type Manifest,
} from '@mishka-release/core';
import { split } from './github.js';

export type EventType = AuditEvent['type'];
export type EventOf<T extends EventType> = Extract<AuditEvent, { type: T }>;

export interface Posted<T extends AuditEvent = AuditEvent> {
  event: T;
  author: string;
  comment: IssueComment;
}

/** The meta repo and who is trusted to write events in it. */
export interface ReleaseScope {
  metaRepo: string;
  owner: string;
  bot: string;
}

export const subIssueTitle = (version: string, part: 'Prechecks' | 'Deploy' | 'Testing') =>
  `Release ${version}: ${part}`;

/** The open release issue, by version or the only one open. */
export async function openReleaseIssue(
  client: GitHubClient,
  scope: ReleaseScope,
  version?: string,
): Promise<{ issue: Issue; manifest: Manifest; version: string }> {
  const found = await findOpenRelease(client, scope.metaRepo, version ? { version } : {});
  return { issue: found.issue, manifest: found.manifest, version: found.version };
}

/** The release issue of a version, open or closed. */
export async function releaseIssue(client: GitHubClient, scope: ReleaseScope, version: string) {
  const { data } = await client.rest.search.issuesAndPullRequests({
    q: `repo:${scope.metaRepo} is:issue label:release in:title "Release ${version}"`,
    per_page: 20,
  });
  const match = data.items.find((item) => item.title === `Release ${version}`);
  if (!match) throw new Error(`No release issue for ${version} in ${scope.metaRepo}`);
  return getIssue(client, { repo: scope.metaRepo, number: match.number });
}

export async function issueState(client: GitHubClient, repo: string, number: number) {
  const { data } = await client.rest.issues.get({ ...split(repo), issue_number: number });
  return { state: data.state, reason: data.state_reason ?? null, body: data.body ?? '' };
}

export const comments = (client: GitHubClient, repo: string, number: number) =>
  listComments(client, { repo, number });

/** Every event comment trusted under `scope`, with who posted it. */
export async function events(
  client: GitHubClient,
  scope: ReleaseScope,
  number: number,
): Promise<Posted[]> {
  const trust = { owners: [normalizeLogin(scope.owner)], bot: scope.bot };
  // One comment at a time, so that each event keeps its comment for timestamps and links.
  return (await comments(client, scope.metaRepo, number)).flatMap((comment) =>
    readEvents([comment], trust).events.map(({ event, author }) => ({ event, author, comment })),
  );
}

/** The events of one type, optionally narrowed. */
export function ofType<T extends EventType>(
  posted: Posted[],
  type: T,
  where: (event: EventOf<T>) => boolean = () => true,
): Posted<EventOf<T>>[] {
  return posted.filter(
    (p): p is Posted<EventOf<T>> => p.event.type === type && where(p.event as EventOf<T>),
  );
}

export async function subIssue(
  client: GitHubClient,
  scope: ReleaseScope,
  parent: number,
  version: string,
  part: 'Prechecks' | 'Deploy' | 'Testing',
): Promise<Issue> {
  const subs = await listSubIssues(client, { repo: scope.metaRepo, number: parent });
  const found = subs.find((sub) => sub.title === subIssueTitle(version, part));
  if (!found) throw new Error(`Release ${version} has no ${part} sub-issue`);
  return found;
}

export interface Item {
  id: string;
  checked: boolean;
  text: string;
}

export function itemsOf(body: string): Item[] {
  return [...readItems(body).values()].map(({ id, checked, text }) => ({ id, checked, text }));
}

/** The first item that `match` accepts. */
export function findItem(body: string, match: (item: Item) => boolean): Item | undefined {
  return itemsOf(body).find(match);
}

/**
 * The issue body with the item's box set to `checked`, changing nothing else.
 *
 * @throws when no box carries the item ID.
 */
export function setBox(body: string, id: string, checked: boolean): string {
  const marker = `<!-- mishka:item ${id} `;
  const lines = body.split('\n');
  const index = lines.findIndex(
    (line) => /^\s*[-*+] \[[ xX]\] /.test(line) && line.includes(marker),
  );
  if (index === -1) throw new Error(`No checkbox item ${id} in the issue`);
  lines[index] = lines[index]!.replace(/\[[ xX]\]/, checked ? '[x]' : '[ ]');
  return lines.join('\n');
}

/** Ticks or unticks a box as the user `client` acts for, as the web UI would. */
export async function setItem(
  client: GitHubClient,
  repo: string,
  number: number,
  id: string,
  checked: boolean,
): Promise<void> {
  const { body } = await issueState(client, repo, number);
  const next = setBox(body, id, checked);
  if (next === body) return;
  await client.rest.issues.update({ ...split(repo), issue_number: number, body: next });
}

export const manifestOf = (body: string, repo: string, number: number) =>
  parseManifest(body, { repo, number });
