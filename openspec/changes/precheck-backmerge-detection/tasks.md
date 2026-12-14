# Tasks

## 1. Backmerge check

- [x] 1.1 Write `packages/core/src/prechecks/builtin/backmerge.ts` and add it to `BUILTIN_PRECHECKS` after commits; verify with tests named "Hotfix missing from source" and "No drift", plus a list longer than 10, using recorded compare fixtures

## 2. Wrap-up

- [x] 2.1 Add a changeset and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate precheck-backmerge-detection --strict`; verify all pass

## Workflow follow-up

- Build after #29 merges. Archive after merge.
