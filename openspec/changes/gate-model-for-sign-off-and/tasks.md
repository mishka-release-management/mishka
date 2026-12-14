# Tasks

## 1. Model and rendering

- [x] 1.1 Write `gateId` and `gatesFor` in `packages/core/src/gates/model.ts`; verify with tests for default IDs and a duplicate ID
- [x] 1.2 Add `GatesView`, the gates section template and the `gates:<environment>` sections to the release layout; verify with a test named "Gates render per environment" and the regenerated release snapshot

## 2. Attribution

- [x] 2.1 Record a `userContentEdits` fixture (GraphQL, newest first, `diff` holding full bodies) under `packages/core/test/fixtures/github/gates/`, and write `tickersFromEditHistory` with paging; verify with tests for a tick by one person, a tick removed and re-added by someone else, and an editor-less version

## 3. Evaluation

- [x] 3.1 Add `signoff.ignored` to the event union and regenerate the schema; verify with a test named "Render a signoff.ignored event" and `pnpm schemas` showing no diff
- [x] 3.2 Write `evaluateGates` in `packages/core/src/gates/evaluate.ts` as design.md says; verify with tests named "Sign-off gate passes", "Sign-off by a non-approver", "Command gate", "Waived gate", "New manifest revision resets sign-off" and "Passed is recorded once"
- [x] 3.3 Export the model, attribution and evaluator from `packages/core/src/index.ts`; verify with `pnpm build`

## 4. Wrap-up

- [x] 4.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate gate-model-for-sign-off-and --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
- Open an issue for team approvers.
