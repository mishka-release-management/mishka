# Tasks

## 1. Migrations check

- [x] 1.1 Write `packages/core/src/prechecks/builtin/migrations.ts` and add it to `BUILTIN_PRECHECKS` after backmerge (or after commits if #30 hasn't landed); verify with tests named "Migration added", "Hook not configured" and "No migration changes", plus removed and renamed files

## 2. Wrap-up

- [x] 2.1 Add a changeset and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate precheck-changed-migration-files --strict`; verify all pass

## Workflow follow-up

- Build after #29 merges. Archive after merge.
