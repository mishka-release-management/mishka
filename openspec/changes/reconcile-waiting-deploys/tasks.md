# Tasks

## 1. Build

- [ ] 1.1 Extract `decideProtection` and add the waiting-runs and pending-deployments adapter calls
- [ ] 1.2 Answer waiting deploys from reconcile through the queue; verify with tests named "Request missed during a restart" and "Nothing waiting"

## 2. Wrap-up

- [ ] 2.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate reconcile-waiting-deploys --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
