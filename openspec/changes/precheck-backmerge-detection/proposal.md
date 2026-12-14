# Proposal

Issue: #30

## Why

A hotfix made straight on the target branch and never merged back into the source branch would be undone by the next release. Prechecks should catch it before anything deploys.

## What Changes

- Add the built-in `backmerge` check. It lists commits on the target branch that the frozen source SHA doesn't contain, as an unticked "Backmerge required" item, and posts a `backmerge.required` event.
- When nothing is missing, or the missing commits change no file, the check passes.
- Event comment prose no longer notifies anyone for an `@name` in the event's data.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `prechecks`: adds backmerge detection.
- `audit-events`: event prose mentions nobody.

## Out of scope

- The post-release backmerge item from `close` (#47).
- Opening the backmerge PR for the team.

## Impact

- New `packages/core/src/prechecks/builtin/backmerge.ts`, added to `BUILTIN_PRECHECKS`. Builds on #29.
- `packages/core/src/state/events.ts`: neutralises `@` in the visible text of every event comment.
