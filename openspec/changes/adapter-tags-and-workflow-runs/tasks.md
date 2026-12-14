# Tasks

## 1. Tags

- [x] 1.1 Record ref fixtures under `packages/core/test/fixtures/github/tags/` (create success, 422 already exists, lightweight and annotated existing refs); verify they load in the fake-fetch helper
- [x] 1.2 Write `createTag` and `TagConflictError` in `packages/core/src/github/adapters/tags.ts`; verify with the tests "Create a tag", "Tag already exists" and "Tag already on the same SHA", asserting that no PATCH request is ever sent

## 2. Workflow runs

- [x] 2.1 Record runs, deployments and deployment-status fixtures under `packages/core/test/fixtures/github/runs/`; verify they load
- [x] 2.2 Write `listWorkflowRuns` in `runs.ts`, paginating runs and matching deployments to runs by run id; verify with the tests "Runs for a SHA", "Run environment unknown" and "No runs"

## 3. Wrap-up

- [x] 3.1 Export both adapters and their types from `@mishka/core`, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate adapter-tags-and-workflow-runs`; verify all pass

## Workflow follow-up

- Archive after merge, after `add-github-client-factory`.
