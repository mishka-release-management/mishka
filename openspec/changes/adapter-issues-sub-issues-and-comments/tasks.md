# Tasks

## 1. Issues and sub-issues

- [x] 1.1 Record fixtures under `packages/core/test/fixtures/github/issues/` for create, get, update, sub-issue add and list, and the "already a sub-issue" error; verify they load in the fake-fetch helper
- [x] 1.2 Write `createIssue`, `getIssue`, `addSubIssue` and `listSubIssues`; verify with the test "Create an issue with sub-issues", including that a repeated `addSubIssue` succeeds
- [x] 1.3 Write `updateIssueBody` with the guard, no-op check and `GitHubConflictError`; verify with the tests "Update body with a guard", "Update body with a current guard" and "Unchanged body is not written"

## 2. Comments

- [x] 2.1 Write `postComment` and `listComments` with pagination; verify with the tests "Post and list comments" and "List more than 100 comments"
- [x] 2.2 Add the test "Comments cannot be edited", asserting the module's exports include no comment edit or delete function

## 3. Wrap-up

- [x] 3.1 Export the adapter and its types from `@mishka/core`, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate adapter-issues-sub-issues-and-comments`; verify all pass

## Workflow follow-up

- Archive after merge, after `add-github-client-factory`.
