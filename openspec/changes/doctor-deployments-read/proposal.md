# Proposal

Issue: #115

## Why

`sync` reads each deploy run's environment from the repo's deployments (#19), which needs Deployments read on every service repo in token mode. Today doctor doesn't check it, so a token passes doctor and then fails in `sync`.

## What Changes

- Add `deployments: read` to the token-mode permissions that doctor checks on each service repo.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli`: doctor checks Deployments read.

## Out of scope

- App mode, which `doctor --app` (#60) already checks against the App's permissions.

## Impact

- `REQUIRED_PERMISSIONS` and the doctor's permission probes in `packages/core`, plus their tests.
