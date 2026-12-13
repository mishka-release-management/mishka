# Tasks

## 1. Core permission checks

- [ ] 1.1 Write the required-permission table in `packages/core/src/github/permissions.ts`; verify `pnpm typecheck` passes
- [ ] 1.2 Record fixtures under `packages/core/test/fixtures/github/doctor/` for a classic token with and without `repo` scope, and a fine-grained token returning 422 and 403 to the write probes; verify they load
- [ ] 1.3 Write `checkPermissions(client, config)` with the scope path and the probe path, returning OK, MISSING or unknown per row; verify with core tests for each fixture and the test "Doctor makes no changes", which asserts every probe body lacks its endpoint's required field and no non-GET request got a 2xx

## 2. mishka doctor

- [ ] 2.1 Write `packages/cli/src/commands/doctor.ts` with grouped output and exit codes; verify with the tests "Missing issue write access", "Healthy setup", "Unreachable repo" and "Service repo without tag access"

## 3. Wrap-up

- [ ] 3.1 Add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-doctor-token-mode`; verify all pass

## Workflow follow-up

- Archive after merge, after `mishka-validate`.
