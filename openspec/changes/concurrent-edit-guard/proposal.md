# Proposal

Issue: #41

## Why

People tick boxes in release issues while `refresh`, `sync` and the App rewrite the same bodies. A write based on a stale read would silently undo someone's tick. Mishka must detect that, merge again from the fresh body, and give up loudly rather than overwrite.

## What Changes

- Add one core helper that every command uses to change an issue body: read, compute the new body and its audit events, write with a guard, and on a conflict re-read, recompute and try once more.
- A second conflict stops with a conflict error that names the issue, which the CLI reports with exit code 2.
- Audit events from the change are posted only after the body write succeeds, so a refused write posts nothing and a retry never posts duplicates.
- Make #20's body guard compare the body text as well as `updated_at`. A new comment changes `updated_at` without touching the body, and a tick in the same second as the read changes the body without always changing `updated_at`.

## Capabilities

### New Capabilities

- `release-lifecycle`: how release commands change the record. This change adds the edit guard; `open` (#37), `refresh` (#39, #40) and `close` (#48) extend it.

### Modified Capabilities

- `github-adapters`: `updateIssueBody`'s guard also checks the body text.

## Out of scope

- `refresh` itself (#39, #40, #42). This change gives it the helper; the end-to-end scenario is tested with a stand-in mutation built from #38's `rerenderSection`.
- Locking. GitHub has no conditional write for issues; the guard narrows the window but can't close it (see design.md).

## Impact

- New `packages/core/src/release/guard.ts`, exported from `@mishka/core`.
- `packages/core/src/github/adapters/issues.ts`: `updateIssueBody` takes an optional `expectedBody`.
