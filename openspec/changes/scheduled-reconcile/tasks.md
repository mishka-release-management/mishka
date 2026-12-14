# Tasks

## 1. Reconcile

- [x] 1.1 Write `reconcile.ts` and give `createServer` a shared queue; verify with tests named "Missed push", "Nothing missed" (zero writes on a counting fake GitHub), "Missed deploy run" and "Reconcile waits for webhook work", plus non-overlapping ticks, `stop()`, and one failing release not stopping the others, using fake timers

## 2. Wiring

- [x] 2.1 Start the scheduler in `main.ts` with `MISHKA_RECONCILE_MINUTES`; verify that a bad value fails at startup

## 3. Wrap-up

- [x] 3.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate scheduled-reconcile --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #55 adds gate re-evaluation to `reconcileRelease`.
