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

## As built

Where this differs from the sections above, this section holds.

- **Repos with no deploy workflow.** No run can show what such a repo has deployed. A tick on its `deploy:<env>:<repo>` item in the last environment counts instead, when the item's fingerprint is of the manifest SHA and the edit history shows that a release owner ticked it, as only owners can vouch for something a permanent tag depends on. Otherwise close says to tick it.
- **Deploys still running.** Close refuses with `DeployInProgressError` while a changed repo has a run, created since the release opened, that has not completed and deploys to the last environment or to none GitHub can name yet (the jobs before the deploy job).
- **Cancel after tagging.** Cancel refuses once the release has its final tag: a trusted `tag.created` names it, or it is on a changed repo at a SHA the manifest has held, which covers a close that stopped before posting. A stray tag on any other commit does not block cancel. A cancellation already recorded is still finished.
- **Revision during close.** The release issue is read again right before the `tag` operation, and before `post-closed`. A change stops close with exit code 1.
- **Tag conflicts** are checked for every changed repo before any write. After a revision that left tags on earlier SHAs, they have to be deleted on purpose before close can finish.
- Close refuses a release recorded as cancelled. Once `release.closed` is recorded, running it again only closes the issues, and refuses if the manifest no longer matches the listed tags.
- The "latest" deploy run is the one that finished last. A rerun posts any `tag.created` that an interrupted run left out. Cancel also closes a sub-issue that `open` made but did not link.

