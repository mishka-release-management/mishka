# Design

## Context

The #16 client handles auth, rate limits and counting. GitHub's REST API has sub-issue endpoints (`POST /repos/{owner}/{repo}/issues/{number}/sub_issues` with `sub_issue_id`, the issue's numeric `id` rather than its number, and `GET .../sub_issues`). `PATCH /issues/{number}` has no conditional-write header, so a guard has to be checked by reading first.

## Goals / Non-Goals

**Goals:**

- No silent overwrite of a human edit.
- Idempotent writes: an unchanged body is never re-sent.

**Non-Goals:**

- Locking. The App's per-issue lock (#53) and the concurrent-edit guard (#41) build on this.

## Decisions

### Lives in core

`packages/core/src/github/adapters/issues.ts` exports `createIssue`, `getIssue` (returns `{ number, id, title, body, updatedAt, state, url }`), `updateIssueBody(client, { repo, number, body, guard })`, `addSubIssue`, `listSubIssues`, `postComment` and `listComments`. There is deliberately no edit or delete function for comments.

### The guard is read-then-write

`updateIssueBody` reads the issue, compares its `updated_at` with `guard`, and throws `GitHubConflictError` (with both timestamps) if they differ. If the stored body already equals the new body, it returns without writing. Otherwise it sends the PATCH and returns the new `updatedAt`.

This leaves a window of one round trip between the read and the write. GitHub gives us no compare-and-swap for issues, so we accept that window here and close it at a higher level: the App processes one release at a time per issue (#53), and #41 re-reads after writing to detect a lost update.

Alternative considered: using `If-Unmodified-Since` or ETags on PATCH. GitHub ignores conditional headers on writes, so this would give false safety.

### Sub-issues use the issue `id`

`addSubIssue(client, { repo, parent, child })` takes issue numbers, reads the child's `id`, and calls the sub-issues endpoint. If GitHub answers that the child is already a sub-issue of this parent, that counts as success, so the call is idempotent.

### Comments page through everything

`listComments` uses the paginate plugin with `per_page=100` and returns comments oldest first, with `{ id, author, body, createdAt, url }`.

## Risks / Trade-offs

- [Read-then-write guard has a small race window] → Documented above; #41 and #53 close it.
- [Sub-issue endpoints have per-parent limits (100 sub-issues)] → An MVP release has one sub-issue per repo, far below the limit. The adapter surfaces GitHub's error if it is reached.
