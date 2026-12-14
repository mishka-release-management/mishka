# Proposal

Issue: #18

## Why

The testing inventory lists every PR that ships in a release, grouped and filtered by label. To build it, Mishka needs the PRs merged between the last release and the release SHA for each repo, plus any commits that reached the branch without a PR, so nothing ships unseen.

## What Changes

- Add a PR adapter in core that lists PRs merged between two refs, with number, title, author, labels, URL and merge SHA.
- Report commits in the range that belong to no merged PR as "unlinked commits".
- Look PRs up in batches through GraphQL, so a release with hundreds of commits costs a handful of calls.

## Capabilities

### New Capabilities

None. `github-adapters` is introduced by `add-github-client-factory` (#16).

### Modified Capabilities

- `github-adapters`: adds the PRs-between-refs requirement.

## Out of scope

- Filtering by `testing.include_labels` and `exclude_labels`, and rendering the inventory (#35).
- Flagging PRs as mid-release (#40).
- Finding the previous release tag; the caller passes both refs.

## Impact

- New `packages/core/src/github/adapters/pulls.ts`, using `compareRefs` (#17, which gains a `files: false` option) for the commit range and the #16 GraphQL client for PR lookups. This change is blocked by #17 as well as #16.
- No new dependencies.
