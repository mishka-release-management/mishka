# Design

## Context

Already in develop:

- `findOpenRelease` (#49), `requireOwner` and trusted events (#112), and `updateIssueGuarded` (#41).
- `evaluateGates` and `promoteRelease` (#44, #45). Promote's first step records gate results and `gate.passed`.
- `syncDeploys` (#43) records `deploy.run` and `deploy.mismatch`.
- `tagShipped` (#46), which is rerunnable and posts `tag.created`.
- `postReleaseBackmerge` (#47), which is rerunnable.
- `mishka open`'s named-operations pattern (#37), and sub-issues found by title under the parent.

## Goals / Non-Goals

**Goals:**

- Every check happens before any write. Every write is a named operation that can tell it's done, so close and cancel can resume.

**Non-Goals:**

- See proposal.

## Decisions

### Events

Add `release.closed { version, tags: [{ repo, tag, sha }] }` and `release.cancelled { version, reason: prose }`, regenerate the schema, and add their visible text.

### Adapter

`closeIssue(client, { repo, number, reason: 'completed' | 'not_planned' })`. Closing an issue that's already closed with the same reason does nothing.

### `closeRelease(client, config, release, { at, actor, signal, cwd, bot })`, in `release/close.ts`

Checks, all before writing:

1. `manifest.env` must be the last environment. Otherwise `ReleaseUsageError`: "promote to <last> first".
2. Call `syncDeploys` first, so the recorded runs are current. This is a write, but it's idempotent and part of the record.
3. Evaluate the last environment's gates, running command gates. Any open gate → `GatesOpenError` (exit 1, listing them).
4. For each changed repo, the latest trusted `deploy.run` in the last environment must be `success` with the manifest SHA. Otherwise throw `DeployNotVerifiedError` (exit 1), naming each repo with the deployed and manifest SHAs, or "no successful <env> deploy recorded".

Then the operations, each skipping what's already done:

- `record-gates`: promote's first step for the last environment (gate results and `gate.passed`).
- `tag`: `tagShipped`.
- `backmerge`: `postReleaseBackmerge`.
- `post-closed`: `release.closed` with the tags from the trusted `tag.created` events. Skipped if a trusted `release.closed` already exists.
- `close-sub-issues`: close the Prechecks, Deploy and Testing sub-issues as completed.
- `close-release`: close the parent as completed.

A failure raises `CloseFailedError { operation }` with a rerun hint, like open's.

### `cancelRelease(client, config, release, { reason, at, actor })`, in `release/cancel.ts`

The reason must be non-blank (the CLI asks for `--reason`). Operations: `post-cancelled` (skipped if a trusted `release.cancelled` exists), then close the sub-issues and the parent as `not_planned`. No tags. A release that has a trusted `release.closed` can't be cancelled.

### CLI

`mishka close [--version] [--json]` and `mishka cancel --reason <text> [--version] [--json]`, both with `requireOwner`. Ctrl-C during a gate hook exits 130.

## Risks / Trade-offs

- [Close writes sync records before it may refuse] → They're accurate records of deploys either way.
