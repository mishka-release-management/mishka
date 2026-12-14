# Proposal

Issue: #40

## Why

When a fix lands mid-release, only that repo needs rechecking, and testers need to see which PRs arrived after the release opened.

## What Changes

- Add `refreshMovedRepos`. For each repo a new manifest revision moved, it reruns that repo's built-in prechecks and command hooks, re-renders only that repo's Prechecks section (keeping ticks), and posts its precheck events. It also rebuilds that repo's Testing section, flagging PRs merged after the release opened as "added mid-release".
- Sections of repos that didn't move are left byte-for-byte unchanged.
- Move hook running out of `mishka open` into a shared helper, so open and refresh run hooks the same way.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-lifecycle`: adds the partial refresh of moved repos.

## Out of scope

- The `refresh` command, gate re-rendering after a revision, and the idempotency harness (#42).

## Impact

- New `packages/core/src/release/refresh-repos.ts`, and `packages/core/src/prechecks/run-hooks.ts` extracted from `release/open.ts`.
- `TestingView` PRs gain `midRelease`, and the testing template shows it.
