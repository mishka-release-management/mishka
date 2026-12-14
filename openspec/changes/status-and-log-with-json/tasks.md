# Tasks

## 1. Finding the release

- [ ] 1.1 Write `findOpenRelease` and `NoOpenReleaseError` in `packages/core/src/release/find.ts`; verify with tests named "One open release" and "Two open releases", plus a version that isn't open, using recorded fixtures

## 2. Status

- [ ] 2.1 Write `ReleaseStatusV1` and `releaseStatus` in `packages/core/src/release/status.ts`, generate `schemas/status.schema.json`, and extend the schema test; verify with core tests and `pnpm schemas` showing no diff
- [ ] 2.2 Write `packages/cli/src/commands/status.ts` and register it; verify with CLI tests named "Human-readable status", "JSON output" (validating with ajv against the published schema) and "No open release"

## 3. Log

- [ ] 3.1 Write `packages/cli/src/commands/log.ts` with `--type`, `--json` and plain-text lines, and register it; verify with a test named "Event log filter" and one for an unknown type

## 4. Wrap-up

- [ ] 4.1 Export the new core functions and types, add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate status-and-log-with-json --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
