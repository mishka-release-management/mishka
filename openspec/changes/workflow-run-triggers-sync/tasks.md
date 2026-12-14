# Tasks

## 1. Runtime

- [ ] 1.1 Write `packages/app/src/runtime.ts`; verify with unit tests for the per-installation index, the cached bot login, `load` returning fresh config, and `null` for a closed release, using a fake GitHub

## 2. Handler

- [ ] 2.1 Write `handlers/workflow-run.ts` and register it in `main.ts`; verify with tests named "Deploy workflow finished", "Non-deploy workflow" and "Run already recorded" (zero writes), driving the server end to end with a signed payload against a fake GitHub

## 3. Wrap-up

- [ ] 3.1 Add a changeset for `@mishka/app`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate workflow-run-triggers-sync --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #54–#56, #58 and #59 reuse the runtime.
