# Tasks

## 1. Engine

- [x] 1.1 Write the types in `packages/core/src/prechecks/builtin/check.ts` and `runBuiltinPrechecks` and `toPrechecksView` in `run.ts`, with `BUILTIN_PRECHECKS` in `index.ts`; verify with tests named "Results are recorded" and "A check fails to run", using fake checks

## 2. Commits ahead

- [x] 2.1 Write the commits check in `commits.ts` and add it to `BUILTIN_PRECHECKS`; verify with tests named "Repo with changes" and "Repo with no changes" (the latter also running `buildDeployView`), using recorded compare fixtures

## 3. Item links

- [x] 3.1 Add `url` to `PrechecksView` items and render it in the prechecks template; verify with a render test and the existing golden tests

## 4. Wrap-up

- [x] 4.1 Export the engine and types from `@mishka/core`, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate precheck-commits-ahead-and-unchanged-repos --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #30, #31 and #32 build on this engine.
