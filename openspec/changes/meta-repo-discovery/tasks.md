# Tasks

## 1. Index

- [x] 1.1 Write `createMetaRepoIndex` and `releasesForRepo` in `packages/core/src/app/meta-repos.ts`; verify with tests named "App finds meta repos by file", "Any name works", "Service repo in two release trains" and "Broken config does not hide others", plus cache expiry and invalidation, using a fake GitHub

## 2. CLI

- [x] 2.1 Add a CLI test named "CLI uses the current repo"

## 3. Wrap-up

- [x] 3.1 Export them, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate meta-repo-discovery --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
