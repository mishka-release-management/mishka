# Proposal

Issue: #23

## Why

When a release command fails with a 403 halfway through, the user has to guess which permission on which repo is missing. `mishka doctor` checks the token against every repo in the config before anything runs and names each missing permission.

## What Changes

- Add `mishka doctor` for token (self-managed) mode. It checks that a token is found, who it belongs to, and, for the meta repo and every service repo, each permission Mishka needs there.
- Report each check as OK or MISSING with the permission name and repo, for example "Issues: write missing for demo-meta". Exit 0 when everything passes and 1 otherwise.
- Never change anything in GitHub while checking.

## Capabilities

### New Capabilities

None. `cli` is introduced by `mishka-init` (#21).

### Modified Capabilities

- `cli`: adds the `mishka doctor` requirement for token mode.

## Out of scope

- App mode: installation coverage and App permissions (#60).
- Fixing anything. `doctor` only reports.
- Checking config validity beyond loading it; that's `validate` (#22), which `doctor` reuses for reachability.

## Impact

- `packages/core/src/github/permissions.ts`: the required-permission table and the checks.
- `packages/cli/src/commands/doctor.ts`.
- Builds on #16 (client and token), #22 (config loading and reachability).
