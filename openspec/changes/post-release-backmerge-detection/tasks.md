# Tasks

## 1. Detection

- [x] 1.1 Add the optional `backmerge` section to the release view and template; verify with a render test
- [x] 1.2 Write `postReleaseBackmerge` in `packages/core/src/release/post-release.ts`; verify with tests named "Fix landed on main during the release", "No drift" and "Run twice", using a fake GitHub

## 2. Wrap-up

- [x] 2.1 Export it, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate post-release-backmerge-detection --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #48 calls it.
