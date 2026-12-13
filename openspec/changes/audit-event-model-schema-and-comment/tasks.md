# Tasks

## 1. Model

- [x] 1.1 Write the `AuditEventV1` union, the `AuditEvent` type and `AuditEventCorruptError` in `packages/core/src/state/events.ts` with the fields in design.md; verify with `pnpm typecheck`

## 2. Rendering

- [x] 2.1 Write `renderEventComment` with one prose function per type and the escaped header; verify with tests in `packages/core/test/state/events.test.ts` named "Render each event type: release.opened", "Render each event type: manifest.revised", "Render each event type: precheck.result", "Render each event type: deploy.run", "Render each event type: deploy.mismatch", "Render each event type: gate.passed", "Render each event type: gate.waived", "Render each event type: tag.created" and "Render each event type: backmerge.required"; each checks the first line parses back to the event and the visible text is one or two sentences

## 3. Reading back

- [x] 3.1 Write `parseEventComment`, `readEvents` and `readIssueEvents`; verify with tests named "Parse events back" and "Corrupt event header", plus a test that a human comment quoting a header partway through is ignored and one that a reason containing `-->` round-trips

## 4. Schema and exports

- [x] 4.1 Generate `schemas/audit-event.schema.json` from `generate-schemas.ts`, extend the schema test to cover it, and export the model, error and functions from `packages/core/src/index.ts`; verify with `pnpm schemas` showing no diff and `pnpm build`

## 5. Wrap-up

- [x] 5.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate audit-event-model-schema-and-comment --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
