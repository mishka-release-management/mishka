# Tasks

## 1. Adapter

- [ ] 1.1 Write `listWorkflowRunsSince`; verify with a test named "Runs of several SHAs" using recorded fixtures

## 2. Sync

- [ ] 2.1 Add `ticked` and `warning` to deploy items and the template; verify with render tests
- [ ] 2.2 Write `syncDeploys` in `packages/core/src/release/sync.ts`; verify with tests named "Successful deploy recorded", "Wrong SHA deployed", "Failed deploy" and "Sync twice", using a fake GitHub

## 3. CLI

- [ ] 3.1 Write `packages/cli/src/commands/sync.ts` and register it; verify with a CLI test

## 4. Wrap-up

- [ ] 4.1 Export them, add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-sync-records-deploy-runs-and --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
