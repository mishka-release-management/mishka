# Tasks

## 1. Events and adapter

- [x] 1.1 Add `release.closed` and `release.cancelled`, with their visible text and the regenerated schema; verify with tests named "Closed event" and "Cancelled event"
- [x] 1.2 Write `closeIssue`; verify with a recorded-fixture test

## 2. Close

- [x] 2.1 Write `closeRelease`, `DeployNotVerifiedError` and `CloseFailedError` in `packages/core/src/release/close.ts`; verify with tests named "Close a completed release", "Close with an open gate", "Close with a deploy mismatch", "Close before the last environment" and "Close resumes", using a fake GitHub

## 3. Cancel

- [x] 3.1 Write `cancelRelease` in `packages/core/src/release/cancel.ts`; verify with a test named "Cancel" and one refusing a closed release

## 4. CLI

- [x] 4.1 Write `close` and `cancel` commands and register them; verify with CLI tests including a missing `--reason`

## 5. Wrap-up

- [x] 5.1 Export them, add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate close-and-cancel --strict`; verify all pass

## 6. Review changes

- [x] 6.1 Verify a repo with no deploy workflow by an owner's tick; test "Close a repo with no deploy workflow"
- [x] 6.2 Refuse while a deploy is running; test "Close while a deploy is running"
- [x] 6.3 Refuse to cancel once release tags exist; test "Cancel after tagging"
- [x] 6.4 Stop before tagging when the manifest was revised; test "Manifest revised before tagging"

## Workflow follow-up

- Archive after merge. #42's idempotency harness covers close.
