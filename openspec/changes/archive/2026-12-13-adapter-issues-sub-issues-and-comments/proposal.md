# Proposal

Issue: #20

## Why

The release record is a parent issue in the meta repo, one sub-issue per service repo, and a trail of audit comments. Every release command reads and writes it, so it needs one adapter that creates issues and sub-issues, updates bodies without overwriting someone else's edit, and posts and lists comments.

## What Changes

- Add an issues adapter in core to create an issue, read an issue with its `updated_at`, and update its body only when the caller's read is still current.
- Add sub-issue support: link an issue as a sub-issue of a parent and list a parent's sub-issues.
- Add comments: post one and list all comments on an issue with author, body and timestamps.

## Capabilities

### New Capabilities

None. `github-adapters` is introduced by `add-github-client-factory` (#16).

### Modified Capabilities

- `github-adapters`: adds the issues, sub-issues and comments requirements.

## Out of scope

- Section markers, the manifest block and audit-event formats (#25 to #27). This adapter moves text; it doesn't parse it.
- Retrying after a conflict. The concurrent-edit guard (#41) decides that.
- Editing or deleting comments. Audit comments are append-only, so the adapter offers no way to change one.

## Impact

- New `packages/core/src/github/adapters/issues.ts` on the #16 client.
- New `GitHubConflictError`, mapped to exit code 2 like other API errors.
- No new dependencies.
