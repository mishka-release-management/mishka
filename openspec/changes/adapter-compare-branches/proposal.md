# Proposal

Issue: #17

## Why

Prechecks need to know, for each repo, how many commits the source branch is ahead of and behind the target, and which files changed. Commits ahead decide whether a repo is `unchanged`, commits behind feed backmerge detection, and changed files drive the migration and env-key checks.

## What Changes

- Add a compare adapter in core that takes a repo and two refs and returns commits ahead (with SHA, message and author), the count behind, the merge-base SHA and every changed file path with its status.
- Page through all commits ahead, past GitHub's 250-commit default.
- Return every changed file even when the comparison touches more than 300 files, which is the most GitHub's compare response lists.

## Capabilities

### New Capabilities

None. `github-adapters` is introduced by `add-github-client-factory` (#16).

### Modified Capabilities

- `github-adapters`: adds the compare requirement.

## Out of scope

- Deciding what counts as a migration or env-key change (#31, #32) or a backmerge (#30). This adapter only reports facts.
- Comparing across forks.
- File contents or patches; only paths and statuses are returned.

## Impact

- New `packages/core/src/github/adapters/compare.ts`, built on the #16 client.
- No new dependencies.
