# Tasks

## 1. Locked deploy environments

- [x] 1.1 Add `locked` to `DeployView` and the deploy template; verify with a test named "Prod locked during uat" and update the golden files

## 2. Promote

- [x] 2.1 Write `promoteRelease` and `GatesOpenError` in `packages/core/src/release/promote.ts`; verify with tests named "Promote after gates pass", "Promote with an open gate" and "Promote out of order", using a fake GitHub with recorded bodies and edit histories

## 3. Waive

- [x] 3.1 Write `waiveGate` in `packages/core/src/release/waive.ts`; verify with core tests for an unknown gate and an already-waived gate

## 4. CLI

- [x] 4.1 Write `promote` and `waive` commands and register them; verify with tests named "Waive by an owner", "Waive by a non-owner" and "Waive without a reason"

## 5. Wrap-up

- [x] 5.1 Export the new functions, add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate promote-and-waive-with-approver-checks --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
