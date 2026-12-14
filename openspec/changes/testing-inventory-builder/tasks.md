# Tasks

## 1. Adapters

- [ ] 1.1 Write `latestReleaseTag` in `github/adapters/tags.ts`; verify with a test named "Highest version wins", plus annotated tags and no tags, using recorded fixtures
- [ ] 1.2 Write `listPullsMergedSince` in `github/adapters/pulls.ts`; verify with a test that stops paging at the cutoff

## 2. Builder

- [ ] 2.1 Write `buildTestingInventory` in `packages/core/src/testing/inventory.ts`; verify with tests named "PRs since the last release", "First release", "Include labels" and "Unchanged repo", and render one result through the testing template

## 3. Wrap-up

- [ ] 3.1 Export the new functions, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate testing-inventory-builder --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
