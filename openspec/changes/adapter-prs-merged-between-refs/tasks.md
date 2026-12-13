# Tasks

## 1. PR adapter

- [ ] 1.1 Record GraphQL `associatedPullRequests` fixtures and compare fixtures under `packages/core/test/fixtures/github/pulls/` for each scenario, covering squash, rebase and merge-commit PRs; verify they load in the fake-fetch helper
- [ ] 1.2 Write the batched GraphQL query builder (50 commits per query) and its result parser; verify with a unit test that 120 commits produce 3 queries
- [ ] 1.3 Write `listPullsBetween` in `packages/core/src/github/adapters/pulls.ts` with the filter, dedupe and unlinked-commit logic; verify with the tests "Merged PRs in range", "Commit with no PR", "PR with several commits listed once", "PR merged into another branch is ignored" and "Empty range"
- [ ] 1.4 Export `listPullsBetween` and its types from `@mishka/core`, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate adapter-prs-merged-between-refs`; verify all pass

## Workflow follow-up

- Archive after merge, after `adapter-compare-branches`.
