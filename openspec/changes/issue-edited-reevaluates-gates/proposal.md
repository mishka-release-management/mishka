# Proposal

Issue: #55

## Why

In App mode, ticking the last sign-off box should pass the gate right away, with no one running a command.

## What Changes

- Add an `issues.edited` handler for release issues. It ignores edits from the bot itself. Otherwise it evaluates the gates of the release's current environment and, when they all pass, records them (`gate.passed`) with `recordGates` as the bot.
- Reconcile (#59) does the same check, so a missed edit webhook is repaired within the hour.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: adds gate re-evaluation.

## Out of scope

- Promotion. Passing gates records them, and moving to the next environment stays a promote (#54).

## Impact

- New `packages/core/src/release/record-passed.ts` (`recordPassedGates`); `recordGates` takes a signal and a refusal check.
- New `packages/app/src/handlers/issues.ts` and a shared `recordGatesAsBot` in the app, which `reconcileRelease` calls after sync. Registered in `main.ts`.
