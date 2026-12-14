# Proposal

Issue: #34

## Why

A hook author shouldn't have to open a release to find out whether their script reads the input correctly and prints a valid result. `mishka hook test` runs one hook locally, with generated or recorded input, and shows exactly what Mishka would make of its output.

## What Changes

- Add `mishka hook test <name>`. It finds the hook in `.mishka.yml` prechecks or in `mishka.yml` command gates, runs it with #33's runner, and prints the input it sent, the parsed result, whether the output matches the hook-result schema, stderr and the time taken.
- Generate sample input from the local checkout by default: the repo from the `origin` remote, the last two commits as `base` and `head`, and the files changed between them.
- `--input <file>` sends the file's contents byte for byte, after checking it matches the hook-input schema.
- `--json` prints the outcome as JSON.
- Exit 0 when the hook's output is a valid result, whatever its status, and 1 when it isn't (invalid output, non-zero exit or timeout).
- Ctrl-C stops the hook's whole process group before Mishka exits.

## Capabilities

### New Capabilities

None. `cli` exists.

### Modified Capabilities

- `cli`: adds the `mishka hook test` requirement.

## Out of scope

- Running hooks as part of a release (#37).
- An `id` field for prechecks in the config schema. Hooks are named by their label, as described in design.md; a config change can come later if labels prove awkward.
- Recording real inputs from a release for replay. `--input` takes any file the author writes or copies.

## Impact

- `packages/cli/src/commands/hook-test.ts`, registered as the `hook test` subcommand.
- `packages/core/src/prechecks/hooks.ts`: `runHook` gains `inputText` (send these exact bytes) and `signal` (an `AbortSignal` that stops the process group). Both are additive.
- `packages/core/src/prechecks/sample.ts`: sample input from a local checkout.
