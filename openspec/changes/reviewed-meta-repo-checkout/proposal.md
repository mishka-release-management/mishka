# Proposal

Issue: #140

## Why

Release commands read `mishka.yml` and run hook commands from the local meta repo checkout. Since #125 that file is the only source of commands, so it has to be the reviewed one: the meta repo's default branch on GitHub, with no local edits.

## What Changes

- Commands that write (`open`, `refresh`, `sync`, `promote`, `waive`, `close` and `cancel`) refuse to run unless the checkout is clean and on the meta repo's default branch, at the commit GitHub has for it.
- `--dry-run` and read-only commands run anyway, with a warning.
- `--allow-unreviewed-config` overrides the check for local testing. The override is recorded in the events the command posts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli`: reviewed meta repo config.

## Out of scope

- App mode, which reads the config from GitHub (#73, #145).

## Impact

- A `requireReviewedConfig(context, client, metaRepo)` check in `packages/cli`, called by the writing commands, plus a git runner for `status --porcelain`, `rev-parse HEAD` and `rev-parse --abbrev-ref HEAD`.
