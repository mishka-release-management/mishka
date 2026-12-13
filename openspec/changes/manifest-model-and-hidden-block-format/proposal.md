# Proposal

Issue: #25

## Why

A release freezes one SHA per repo when it opens, and every later command needs to read those SHAs back exactly. State lives in GitHub, not a database, so the manifest is stored as a hidden block in the release issue body that humans can't see in the rendered issue but Mishka can parse and rewrite.

## What Changes

- Add a versioned manifest model: format version, revision number, current environment, and one entry per repo with its frozen SHA and whether it changed in this release.
- Serialize the manifest into one hidden `<!-- mishka:manifest {...} -->` block and parse it back, so a parsed manifest equals the one written.
- Replace the block in place when the body already has one, and leave the rest of the body untouched.
- Fail with a "manifest corrupt" error that names the issue when the block is not valid JSON, does not match the model, is not closed, or appears more than once. Writing refuses the same bodies.

## Capabilities

### New Capabilities

- `manifest`: the release manifest model and its hidden-block format in the issue body.

### Modified Capabilities

None.

## Out of scope

- Deciding the manifest's contents: freezing SHAs is `open` (#37), revisions are `refresh` (#39).
- Rebuilding a missing or corrupt manifest from audit events (a risk listed in the MVP spec, for a later issue).
- Reading or writing the issue itself. Callers use the issues adapter (#20) and pass the body in.

## Impact

- New `packages/core/src/state/manifest.ts`, exported from `@mishka/core`.
- No new dependencies: zod is already in core.
