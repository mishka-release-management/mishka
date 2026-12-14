# Tasks

## 1. Shared hooks

- [x] 1.1 Extract `runRepoHooks` into `packages/core/src/prechecks/run-hooks.ts` and use it in `open`; verify the open tests still pass unchanged

## 2. Partial refresh

- [x] 2.1 Add `midRelease` to `TestingView` and the template; verify with a render test
- [x] 2.2 Write `refreshMovedRepos` in `packages/core/src/release/refresh-repos.ts`; verify with tests named "Only the moved repo is rechecked" (asserting byte-for-byte unchanged sections and no calls for demo-web), "New PR mid-release" and "Ticks survive a recheck"

## 3. Wrap-up

- [x] 3.1 Export it, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate rerun-prechecks-per-repo-and-flag-mid-release --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #42 calls it.
