# Proposal

Issue: #29

## Why

A release manager first wants to know what each repo brings to the release, and which repos bring nothing and can be skipped. This change also lays down the built-in precheck engine that the backmerge (#30), migrations (#31) and env keys (#32) checks plug into.

## What Changes

- Add the built-in precheck engine. For one repo, it compares the target branch with the frozen source SHA once, runs the built-in checks in a fixed order, and returns the repo's status (`changed` or `unchanged`), its Prechecks items and its audit events.
- Add the first check, commits ahead. It reports "N commits ahead" with a compare link, or marks the repo unchanged.
- Let a Prechecks item carry a link.

## Capabilities

### New Capabilities

- `prechecks`: the built-in checks run on each repo when a release opens.

### Modified Capabilities

None.

## Out of scope

- The backmerge, migrations and env keys checks (#30, #31, #32). Each adds one entry to the engine's list.
- Running team command hooks next to the built-ins, and writing the Prechecks sub-issue. `mishka open` (#37) combines the two and writes them.
- Rerunning on refresh (#40).

## Impact

- New `packages/core/src/prechecks/builtin/` with `check.ts` (the types), `run.ts` (the engine), `commits.ts` and `index.ts` (the ordered list). They're exported from `@mishka/core`.
- `PrechecksView` items gain an optional `url`, and the prechecks template renders it.
