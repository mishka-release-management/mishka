# Design

## Context

- **`gateChecker` and `recordGates` (#44, `release/gate-check.ts`).** They evaluate an environment's gates against trusted ticks and events, run command gates through `runHook`, and write the gates section and `gate.passed` only when every gate passes and the manifest is unchanged. They take `{ environment, at, actor, cwd, signal, runHook, bot }`.
- **App runtime (#57).** Provides `load`, `botLogin` and `keyFor`.
- **Hook workspace (#56).** App hooks are off unless `MISHKA_APP_HOOKS=on`. When they're off, a command gate reads as manual, so it stays open until an owner waives it.
- **Reconcile (#59).** `reconcileRelease` runs refresh, then sync.

## Goals / Non-Goals

**Goals:**

- Record a gate pass as soon as the last tick lands, with no write loops.

**Non-Goals:**

- See proposal.

## Decisions

### Handler, in `handlers/issues.ts`

`keyOf` for `issues`/`edited` returns `[]` when any of these hold:

- `payload.sender.login` equals `botLogin()`.
- The body didn't change (`changes.body` is absent).
- The issue isn't a release issue. That means the repo isn't a meta repo in the index, or the body has no manifest marker; a cheap marker check runs on the payload body.

Otherwise it returns `keyFor(repo, issue.number)`.

`handle` calls `load`, then `recordGatesAsBot`.

### `recordGatesAsBot(runtime, client, loaded, signal)`

It opens the hook workspace and calls core's `recordPassedGates` (`release/record-passed.ts`), so that the release logic stays in core. That function:

- Builds `gateChecker` with the workspace's `runHook` and the bot, and reads the issue again.
- Evaluates without running anything. If a sign-off is open, it returns without writes, so that no hook runs for a half-ticked issue.
- Returns early, with no writes, when every gate has passed or been waived and no pass is left to record. A gate added to `mishka.yml` later, or an event that could not be posted, is therefore still recorded.
- Otherwise it calls `recordGates` with `environment: manifest.env`. If any gate is open, nothing is written.
- Before each write it refuses a closed issue, and a release whose issue differs from its trusted events: closed or cancelled, another version than `release.opened`, or a manifest revision, repos, SHAs or changed/unchanged statuses other than the `manifest.revised` events have (`recordedManifest`, which the protection rule reads too). A hook asked about an edited manifest would otherwise leave a pass that still counts once the edit is undone.

The actor is the bot. The recorded ticks already carry who approved.

A recorded pass of a sign-off gate does not outlive its tick: every evaluation reads the box and its history again. A recorded pass of a command gate counts for the rest of the manifest revision.

### Reconcile

`reconcileRelease` calls `recordGatesAsBot` after sync, on a fresh load, inside the same try/log pattern. A failure doesn't hide the sync result.

## Risks / Trade-offs

- [With hooks on, a command gate that has not passed runs on each edit and each reconcile once every sign-off is in] → A hook only reads, and its first pass is recorded and not run again.
- [`gate.passed` carries no revision and counts from where it is posted] → The queue keeps the App's own refresh out of the way; a `mishka refresh` from a CLI between the body write and the comment is still possible, as it is for promote.
- [Every edit by a human costs an issue read and an events read] → Edits to release issues are rare, and the bot's own edits are skipped in `keyOf` without reads.
