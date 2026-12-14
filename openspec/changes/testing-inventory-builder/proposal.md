# Proposal

Issue: #35

## Why

Testers need one list of what changed in the release: every pull request merged since the last release, grouped by repo, so each one can be validated and ticked off.

## What Changes

- Add a testing inventory builder. For each changed repo, it finds the last release tag, lists the PRs merged into the source branch between that tag and the frozen SHA, filters them by `testing.include_labels` and `testing.exclude_labels`, and returns the Testing sub-issue's view.
- A repo with no release tag lists the PRs merged into its source branch in the last 30 days, with a note saying so.
- Add a tag lookup that finds the latest release tag from the `release.id` pattern.

## Capabilities

### New Capabilities

- `testing-inventory`: what goes into the Testing sub-issue.

### Modified Capabilities

- `github-adapters`: adds listing release tags and recently merged PRs.

## Out of scope

- Writing the Testing sub-issue (`mishka open`, #37) and mid-release PRs on refresh (#40).
- Behaviour-level test notes written by an agent (post-MVP).

## Impact

- New `packages/core/src/testing/inventory.ts`, plus additions to `github/adapters/tags.ts` and `github/adapters/pulls.ts`. All are exported from `@mishka/core`.
