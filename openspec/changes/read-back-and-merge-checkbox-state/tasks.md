# Tasks

## 1. Item markers in rendering

- [ ] 1.1 Add `id` and `fact` to the checkbox items in the views, compute fingerprints in `render.ts`, and emit item markers from the prechecks, deploy and testing templates; verify by regenerating the four snapshots and reading the diff
- [ ] 1.2 Make `buildDeployView` (#36) set `deploy:<env>:<repo>` IDs with the manifest SHA as the fact; verify with its existing tests updated

## 2. Merge

- [ ] 2.1 Write `readItems`, `mergeCheckboxState` and `rerenderSection` in `packages/core/src/render/checkboxes.ts`; verify with tests in `packages/core/test/render/checkboxes.test.ts` named "Ticked box survives a refresh", "Fact changed under a ticked box", "Item removed" and "Marker text inside a value"
- [ ] 2.2 Write the fast-check property test with 1,000 runs; verify with a test named "Property test"

## 3. Audit event

- [ ] 3.1 Add `checklist.changed` to the event union with its prose, and regenerate `schemas/audit-event.schema.json`; verify with a test named "Render a checklist.changed event" and `pnpm schemas` showing no diff

## 4. Wrap-up

- [ ] 4.1 Export the new functions from `packages/core/src/index.ts`, add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate read-back-and-merge-checkbox-state --strict`; verify all pass

## Workflow follow-up

- Archive after merge, after `template-rendering-and-default-templates`, `deploy-checklist-renderer` and `audit-event-model-schema-and-comment`.
