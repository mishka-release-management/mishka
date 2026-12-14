# Proposal

Issue: #152

## Why

From the #140 review: on Windows, process lookup can find a `git.exe` in the working directory before `PATH`. The CLI runs git with `cwd` set to the meta repo checkout, so a planted `git.exe` there could run.

## What Changes

- Every git call in the CLI and core runs with a working directory outside the checkout, passing the checkout with `git -C <dir>`.
- The git binary is resolved from `PATH` once, and never from the checkout.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cli`: executables come from PATH only

## Out of scope

- Hook commands, which run through a shell by design in a reviewed checkout or the App's workspace.
- `gh`, which already runs without a checkout `cwd`.

## Impact

- `core/github/remote.ts` (`runGit`), `cli/compare-checkout.ts` (`git`), `cli/env-file.ts` (`check-ignore`), and tests.
