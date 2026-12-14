# Proposal

Issue: #47

## Why

A fix shipped from the target branch during a release has to flow back into the source branch, or the next release undoes it.

## What Changes

- Add `postReleaseBackmerge`. For each repo in the release, it checks what the source branch lacks: changes made on the target branch, and, for a changed repo, the shipped manifest SHA if the source no longer contains it. For each repo that lacks something, it adds a manual "Post-release backmerge" item to a new section of the release issue and posts a `backmerge.required` listing the missing commits.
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
