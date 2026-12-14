# Proposal

Issue: #19

## Why

`close` tags the SHAs that shipped, and `sync` records which deploy runs used which SHA. Both need an adapter that creates a tag without ever moving one and finds the deploy workflow runs for a commit.

## What Changes

- Add a tags adapter in core that creates a tag on a SHA, succeeds without writing when the tag already points at that SHA, and refuses when it points elsewhere.
- Add a runs adapter that lists runs of one workflow file for a commit SHA, with id, URL, status, conclusion, timestamps and the environment the run deployed to.

## Capabilities

### New Capabilities

None. `github-adapters` is introduced by `add-github-client-factory` (#16).

### Modified Capabilities

- `github-adapters`: adds the tags and workflow-runs requirements.

## Out of scope

- Deciding which SHAs to tag and when (#46), and recording runs as audit events (#43).
- RC tags; they use the same `createTag` call later.
- Dispatching workflows. Mishka records runs; it doesn't start them in the MVP.

## Impact

- New `packages/core/src/github/adapters/tags.ts` and `runs.ts` on the #16 client.
- No new dependencies.
- Deploy workflows report their environment through GitHub deployments, which jobs create when they declare `environment:`. The App's protection rule (#58) needs that too.
