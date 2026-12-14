# Proposal

Issue: #33

## Why

Every team has checks Mishka can't know about: feature flags defined, a change request approved, a schema registry updated. Command hooks let a team write those checks in any language. Mishka runs an executable, sends it context as JSON and reads one JSON result back. Other people's code depends on that contract, so it has to be versioned, validated strictly and safe against hooks that hang or print garbage.

## What Changes

- Add the hook contract v1 as zod schemas: the input Mishka sends (release, stage, environment, repo, base and head SHAs, manifest revision, changed files) and the result a hook returns (`status`, `summary`, optional `details` and `links`).
- Publish both as JSON Schemas, `schemas/hook-input.schema.json` and `schemas/hook-result.schema.json`.
- Add a hook runner. It sends the input on stdin and in the file named by `MISHKA_HOOK_INPUT`, enforces the timeout (default 120 seconds), and records any non-zero exit, invalid output or timeout as `fail` with stderr attached.
- Turn a hook outcome into a `precheck.result` audit event (#26) and into a checklist line. A `manual` result renders as an unticked checkbox for a person to resolve.

## Capabilities

### New Capabilities

- `hooks`: the command-hook contract and the runner.

### Modified Capabilities

None.

## Out of scope

- `mishka hook test` (#34), which calls this runner from the CLI.
- Deciding which hooks run when, and posting the events: the precheck pipeline in `open` (#37) and `refresh` (#40).
- Gate hooks. They use the same contract with `stage: "gate"`; the schema allows it, and the gate model (#44) calls the runner.
- Item markers and keeping a ticked manual box ticked across renders (#38).
- Running hooks anywhere but the caller's machine. The MVP spec rules that out.

## Impact

- New `packages/core/src/prechecks/contract.ts` and `packages/core/src/prechecks/hooks.ts`, exported from `@mishka/core`.
- `packages/core/scripts/generate-schemas.ts` writes the two new schemas.
- No new runtime dependencies: `node:child_process`, `node:fs/promises` and `node:os`.
