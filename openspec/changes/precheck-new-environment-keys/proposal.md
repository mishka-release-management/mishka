# Proposal

Issue: #32

## Why

A new environment variable has to be set in every environment before the code that reads it deploys. Prechecks should list every key the release adds or removes.

## What Changes

- Add the built-in `env` check. When the repo's `hooks.env_schema` file (for example `.env.example`) changed in the release, it compares the keys at the merge base with the keys at the frozen SHA, and lists added and removed keys as an unticked "New env keys configured" item.
- Add a small adapter that reads a file's text at a ref.
- A repo with no env schema configured gets a manual "Check for new env keys" item.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `prechecks`: adds the env keys check.
- `github-adapters`: adds reading a file at a ref.

## Out of scope

- Checking that keys are actually set anywhere.
- Formats other than dotenv style.

## Impact

- New `packages/core/src/prechecks/builtin/env-keys.ts`, added to `BUILTIN_PRECHECKS`. Builds on #29.
- New `packages/core/src/github/adapters/contents.ts`.
