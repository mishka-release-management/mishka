# Proposal

Issue: #39

## Why

Fixes land on source branches during a release. Each one must become a new, numbered manifest revision with an audit event, so the record always says exactly which SHAs the release is made of.

## What Changes

- Add `reviseManifest`. It reads each repo's source branch head and compares it with the manifest. If any moved, it writes revision N+1 (with the new SHAs, and status `changed` for moved repos) and updates the release issue's repositories table. It posts exactly one `manifest.revised` naming each moved repo's old and new SHA and a compare link.
- It returns the moved repos, so refresh (#42) can rerun their prechecks (#40).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-lifecycle`: adds manifest revisions.

## Out of scope

- The `refresh` command and its idempotency harness (#42), rerunning prechecks (#40) and RC tags (#46).

## Impact

- New `packages/core/src/release/revise.ts`, exported from `@mishka/core`.
