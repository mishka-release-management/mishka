# Tasks

## 1. Events

- [ ] 1.1 Add `details` to `precheck.result`, set it in `hookEvent` for runner failures, cap `renderEventComment`, and regenerate the schema; verify with tests named "Hook details recorded" and "Oversized details cut"

## 2. Plan phase

- [ ] 2.1 Write `getBranchHead` in `github/adapters/repos.ts`, with a recorded-fixture test
- [ ] 2.2 Write `planRelease` in `packages/core/src/release/open.ts`; verify with a core test of the plan (manifest, statuses, bodies, operation list)

## 3. Write phase

- [ ] 3.1 Write `openRelease`, its operations and `ReleaseAlreadyOpenError` and `OpenFailedError`, with hook items through the prechecks template; verify with tests named "Open a release", "Release already open", "Partial failure" and "Manual hook result keeps its tick", using a fake GitHub that records writes

## 4. CLI

- [ ] 4.1 Write `packages/cli/src/commands/open.ts` with `--dry-run`, `--resume`, `--json`, `requireOwner` and signal handling, and register it; verify with tests named "Dry run writes nothing" and "Interrupted while a hook runs"

## 5. Wrap-up

- [ ] 5.1 Export the new functions, add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate mishka-open-with-dry-run --strict`; verify all pass

## Workflow follow-up

- Archive after merge. Blaise to run "Open a release" on the demo org before main.
