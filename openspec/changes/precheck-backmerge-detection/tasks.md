# Tasks

## 1. Backmerge check

- [x] 1.1 Write `packages/core/src/prechecks/builtin/backmerge.ts` and add it to `BUILTIN_PRECHECKS` after commits; verify with tests named "Hotfix missing from source" and "No drift", plus a list longer than 10, using recorded compare fixtures

## 2. Review changes

- [x] 2.1 Pass when the missing commits change no file; verify with a test named "Only merge commits on the target"
- [x] 2.2 Neutralise `@` in event prose in `state/events.ts`; verify with a test named "An @name in event prose does not notify"

## 3. Wrap-up

- [x] 3.1 Add a changeset and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate precheck-backmerge-detection --strict`; verify all pass

## Workflow follow-up

- Build after #29 merges. Archive after merge.
