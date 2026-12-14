# Design

## Context

#20's `updateIssueBody(client, { repo, number, body, guard })` re-reads the issue and throws `GitHubConflictError` when `updated_at` differs from `guard`. GitHub has no conditional write for issues, so a check-then-write window always remains. `updated_at` has one-second resolution, and it also moves when a comment is posted. #38's `rerenderSection` returns the new body plus an optional `checklist.changed` event. `GitHubApiError` subclasses carry exit code 2 through the CLI's `runCommand`.

## Goals / Non-Goals

**Goals:**

- A person's edit made between Mishka's read and write is never overwritten silently.
- Audit events match what was actually written: never posted for a refused write, never posted twice.

**Non-Goals:**

- True locking, which GitHub doesn't offer.

## Decisions

### Guard on the body text

`updateIssueBody` gains `expectedBody?: string`. When it is given, the write is refused if the current body differs from it, whatever `updated_at` says. When `updated_at` moved but the body is identical (a comment, a label), the write goes ahead. Without `expectedBody` the old `updated_at`-only check stays, so existing callers keep working.

### The helper, in `packages/core/src/release/guard.ts`

```ts
updateIssueGuarded(client, issue: IssueRef,
  change: (current: Issue) => { body: string; events?: AuditEvent[] } | Promise<…>,
): Promise<{ issue: Issue; events: AuditEvent[] }>
```

1. `getIssue`, then `change(current)`.
2. `updateIssueBody` with `guard: current.updatedAt` and `expectedBody: current.body`.
3. On `GitHubConflictError`, go back to step 1 once. `change` runs again on the fresh issue, so the merge sees the person's tick.
4. A second conflict throws `IssueConflictError` (a `GitHubConflictError` with exit code 2), with the message "acme/meta#12 changed twice while Mishka was updating it; nothing was written. Run the command again."
5. After a successful write, each event from the winning `change` call is posted in order with #26's `renderEventComment` and #20's `postComment`. Events from refused attempts are dropped.

`change` must be pure: no writes, because it can run twice. The doc comment says so.

### If posting an event fails

The body is already written, so the event would be lost. The helper retries each post through the client's normal retry and throttling. If one still fails, it throws an error that lists the events it couldn't post, with their full JSON, so the person can see what wasn't recorded. Exit code 2. This is rare, and it's visible, not silent. Posting first would be worse: every post moves `updated_at` and would make the body write conflict with itself.

### Remaining window

Between the guard's re-read and the `PATCH`, an edit can still slip in; the gap is one request. The design documents it rather than pretending to close it.

## Risks / Trade-offs

- [`change` running twice costs two renders] → Renders are pure and cheap.
- [A busy issue conflicts twice] → The command exits 2 and says to run it again, which is safe because every command is idempotent.
