# Proposal

Issue: #22

## Why

A release that starts with a typo in a repo name or a missing branch fails halfway through, after some writes have happened. `mishka validate` catches every config, repo and branch problem up front, names each one, and exits non-zero so CI can gate on it.

## What Changes

- Add `mishka validate`, which loads `mishka.yml` and each repo's `.mishka.yml` with the config loader (#15), then checks that every listed repo is reachable and that its source and target branches exist.
- Print one OK line per repo when everything passes, and one specific error per problem otherwise. All problems are reported in one run, not just the first.
- Exit 0 when valid, 1 for any config, repo or branch problem, and 2 for auth or unexpected API errors.
- `--json` prints the same result as JSON.

## Capabilities

### New Capabilities

None. `cli` is introduced by `mishka-init` (#21).

### Modified Capabilities

- `cli`: adds the `mishka validate` requirement.

## Out of scope

- Token permissions (#23, `mishka doctor`). `validate` only checks that repos and branches can be read.
- Checking that deploy workflow files exist, that approvers are real users, or hook commands. Those can be added as their own checks later.

## Impact

- `packages/cli/src/commands/validate.ts`.
- `packages/core/src/config/validate.ts`: the checks, returning a list of results, so the App can reuse them.
- Uses #15's loader and #16's client. The issue also lists #17 as a blocker; the plan reads branches directly and doesn't need compare, so #17 isn't required.
