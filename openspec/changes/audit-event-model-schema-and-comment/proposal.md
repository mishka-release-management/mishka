# Proposal

Issue: #26

## Why

Mishka's audit trail is the release issue's comments. Every state change needs a comment a person can read, and a machine-readable header so `status`, `log`, `refresh` and the App can read the history back without a database.

## What Changes

- Add a versioned audit event model covering the nine event types in the MVP spec: `release.opened`, `manifest.revised`, `precheck.result`, `deploy.run`, `deploy.mismatch`, `gate.passed`, `gate.waived`, `tag.created` and `backmerge.required`.
- Render an event as a comment: a hidden `<!-- mishka:event {...} -->` header on the first line, then one or two readable sentences.
- Parse events back from a list of issue comments, skipping human comments and keeping posting order.
- Publish the event JSON Schema next to the config schemas, so other tools can read the trail.

## Capabilities

### New Capabilities

- `audit-events`: the event model, its comment format and reading events back.

### Modified Capabilities

None.

## Out of scope

- Posting comments and deciding when to emit each event: the commands that emit them (#37 onward) do that with the issues adapter (#20).
- Corrections that reference an earlier event. The model leaves room for them through `v`; no command needs them yet.
- Checking who posted a comment. In App mode only `mishka[bot]` should write events; that check belongs with the App handlers (M5).

## Impact

- New `packages/core/src/state/events.ts`, exported from `@mishka/core`.
- `packages/core/scripts/generate-schemas.ts` writes `schemas/audit-event.schema.json`.
