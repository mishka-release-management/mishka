# Proposal

Issue: #46

## Why

Tags mark exactly what shipped, and they never move. Optional release-candidate tags mark each revision as it's made.

## What Changes

- Add `tagShipped`. It tags each changed repo's final manifest SHA with `release.id` (`{version}` filled in) and posts a `tag.created` per new tag. Unchanged repos get no tag. An existing tag on the same SHA is left alone with no event, and one on another SHA fails, naming both SHAs.
- Add `tagRevision`. When `release.rc_tags` is true, it tags a revision's changed repos with `<id>-rc.<rev>`.
- `mishka open` gets a `tag-rc` operation after `post-manifest-revised`, so rev 1 is tagged when RC tags are on.

## Capabilities

### New Capabilities

- `tagging`: release and release-candidate tags.

### Modified Capabilities

None.

## Out of scope

- Calling `tagShipped` from `close` (#48), and calling `tagRevision` from refresh (#42).

## Impact

- New `packages/core/src/release/tags.ts`, plus one operation in `release/open.ts`.
