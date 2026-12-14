# Tasks

## 1. File adapter

- [x] 1.1 Write `getFileText` in `packages/core/src/github/adapters/contents.ts`; verify with a test named "Missing file" and one for a found file, using recorded fixtures

## 2. Env keys check

- [x] 2.1 Write `packages/core/src/prechecks/builtin/env-keys.ts` and add it last in `BUILTIN_PRECHECKS`; verify with tests named "Key added", "Key removed" and "Env schema not configured", plus a value-only change and an added file

## 3. Wrap-up

- [x] 3.1 Export `getFileText`, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate precheck-new-environment-keys --strict`; verify all pass

## Workflow follow-up

- Build after #29 merges. Archive after merge.
