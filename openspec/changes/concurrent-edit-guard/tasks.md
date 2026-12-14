# Tasks

## 1. Adapter

- [x] 1.1 Add `expectedBody` to `updateIssueBody` in `packages/core/src/github/adapters/issues.ts`; verify with tests named "A comment arrives between read and write" and "A tick in the same second", plus the existing guard tests still passing

## 2. Helper

- [x] 2.1 Write `updateIssueGuarded` and `IssueConflictError` in `packages/core/src/release/guard.ts` with the steps in design.md; verify with tests in `packages/core/test/release/guard.test.ts` named "Person edits during a refresh" (using `rerenderSection` as the change, and a recorded fixture where the first re-read shows a new tick), "Repeated conflict" and "Events wait for the write"
- [x] 2.2 Add a test where posting an event fails after the write, checking the error lists the unposted event; verify it passes
- [x] 2.3 Export the helper and error from `packages/core/src/index.ts`; verify with `pnpm build`

## 3. Wrap-up

- [x] 3.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate concurrent-edit-guard --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
