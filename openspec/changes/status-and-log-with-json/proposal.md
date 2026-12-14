# Proposal

Issue: #49

## Why

People want to know where a release stands without reading the whole issue, and agents and scripts need the same answer as data. `mishka status` summarises the release, and `mishka log` lists its audit events. Both read only and both offer `--json`.

## What Changes

- Add a way to find the open release issue in the meta repo, shared by every command that acts on a release.
- Add `mishka status`. It shows the version, the issue link, the current environment, the manifest revision, each repo's SHA and status, and every environment's gates with their state and owners. `--json` prints a status document that validates against a published `schemas/status.schema.json`.
- Add `mishka log`, which lists the release's audit events oldest first, one line each. It can filter with `--type` (repeatable) and print with `--json`.
- Both commands write nothing and never run hooks.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli`: adds `mishka status` and `mishka log`.
- `release-lifecycle`: adds finding the open release.

## Out of scope

- Slash-command versions for App mode (M5).
- Status across several releases, and history of closed releases. `--version` picks one open release.
- Running command gates to refresh their state. Status reports the recorded state; `promote` (#45) runs them.

## Impact

- New `packages/core/src/release/find.ts` and `packages/core/src/release/status.ts`, exported from `@mishka/core`, and a generated `schemas/status.schema.json`.
- New `packages/cli/src/commands/status.ts` and `packages/cli/src/commands/log.ts`.
