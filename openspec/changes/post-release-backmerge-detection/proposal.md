# Proposal

Issue: #47

## Why

A fix shipped from the target branch during a release has to flow back into the source branch, or the next release undoes it.

## What Changes

- Add `postReleaseBackmerge`. For each changed repo, it checks whether the shipped manifest SHA is contained in the repo's source branch. For each one that isn't, it adds a manual "Post-release backmerge" item to a new section of the release issue and posts a `backmerge.required` listing the missing commits.
- If nothing drifted, nothing is added.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-lifecycle`: adds post-release backmerge detection.

## Out of scope

- Calling it from `close` (#48), and opening backmerge PRs.

## Impact

- New `packages/core/src/release/post-release.ts`, plus an optional `backmerge` section in the release layout and template.
