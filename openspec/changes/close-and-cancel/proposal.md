# Proposal

Issue: #48

## Why

A release must end in one of two recorded ways. Either it's closed, with verified deploys, tags on exactly what shipped and any backmerges listed, or it's cancelled with a reason and no tags.

## What Changes

- Add `mishka close`. It requires the release to be in its last environment, every gate there to pass, and every changed repo's last recorded deploy there to be a successful run of its manifest SHA. It then records the gates, tags the shipped SHAs, adds any post-release backmerge items, posts a `release.closed` summary, and closes the sub-issues and the release issue as completed.
- Add `mishka cancel --reason`. It posts `release.cancelled` with the reason and closes everything as "not planned", with no tags.
- Both run as named, resumable operations, like `open`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-lifecycle`: adds close and cancel.
- `audit-events`: adds `release.closed` and `release.cancelled`.

## Out of scope

- Slash commands (#54).

## Impact

- New `packages/core/src/release/close.ts` and `release/cancel.ts`, plus CLI commands `close` and `cancel`.
- A `closeIssue` adapter in `github/adapters/issues.ts`, and two event types in `state/events.ts` with the regenerated schema.
