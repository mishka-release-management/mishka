# Tasks

## 1. Compare adapter

- [ ] 1.1 Record compare fixtures under `packages/core/test/fixtures/github/compare/` for each scenario (fake tokens only), including a 450-file case with the 300-file first page and two recursive trees; verify each fixture loads in the fake-fetch helper from #16
- [ ] 1.2 Write `compareRefs` in `packages/core/src/github/adapters/compare.ts`, paginating commits until `ahead_by` is reached; verify with the tests "Source ahead of target", "More than 250 commits ahead" and "Unchanged repo"
- [ ] 1.3 Add the tree-diff fallback against the merge base when the first page lists 300 files, and fail on a truncated tree; verify with the tests "More than 300 changed files" and "Target has commits the source lacks"
- [ ] 1.4 Map a 404 to a `GitHubApiError` naming the repo and refs; verify with the test "Unknown ref"
- [ ] 1.5 Export `compareRefs` and its result type from `@mishka/core`, add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate adapter-compare-branches`; verify all pass

## Workflow follow-up

- Archive `add-github-client-factory` first, then this change after merge.
