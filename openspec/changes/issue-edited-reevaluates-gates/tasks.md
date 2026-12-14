# Tasks

## 1. Gates

- [ ] 1.1 Write `recordGatesAsBot` in the app; verify with unit tests using a fake GitHub

## 2. Handler

- [ ] 2.1 Write `handlers/issues.ts` and register `issues`/`edited`; verify with tests named "Last approval ticked", "Edit by the bot itself", "Gates still open" and "Gates already recorded" (zero writes), end to end through the signed server

## 3. Reconcile

- [ ] 3.1 Call `recordGatesAsBot` from `reconcileRelease`; verify with a test named "Reconcile records a missed tick", and check that the existing "Nothing missed" test still makes zero writes

## 4. Wrap-up

- [ ] 4.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate issue-edited-reevaluates-gates --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
