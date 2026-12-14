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

- Builds `gateChecker` with the workspace's `cwd` and `runHook` and the bot.
- Returns early, with no writes, when a trusted `gate.passed` already exists for `manifest.env` at `manifest.rev`.
- Evaluates the gates. If any is open, it returns without writes.
- Otherwise it calls `recordGates` with `environment: manifest.env`.

The actor is the bot. The recorded ticks already carry who approved.

### Reconcile

`reconcileRelease` calls `recordGatesAsBot` after sync, on a fresh load, inside the same try/log pattern. A failure doesn't hide the sync result.

## Risks / Trade-offs

- [Every edit by a human costs an issue read and an events read] → Edits to release issues are rare, and the bot's own edits are skipped in `keyOf` without reads.
