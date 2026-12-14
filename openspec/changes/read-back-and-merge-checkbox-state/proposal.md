# Proposal

Issue: #38

## Why

People tick boxes in the release issues: a manual precheck verified, a repo deployed, a PR tested. Every `refresh` and `sync` re-renders those sections. A re-render must keep each tick unless the fact behind it changed, and must say so in the audit trail when it drops one, or the issue can't be trusted as the record.

## What Changes

- Every checkbox Mishka renders carries a hidden item marker with a stable item ID and a fingerprint of the fact it stands for: `- [ ] <!-- mishka:item precheck:api:migrations 3a9c1e2b44d0 --> Migrations reviewed (2 files)`.
- Before a section is rewritten, Mishka reads which items are ticked. After rendering, it ticks the same items again when their fingerprint is unchanged.
- A ticked item whose fact changed is left unticked. A ticked item that no longer exists is dropped. Both are recorded in one new `checklist.changed` audit event per section.
- A single `rerenderSection` call does the read, merge and write, and returns the event to post.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `rendering`: adds item markers and checkbox state.
- `audit-events`: adds the `checklist.changed` event type.

## Out of scope

- Deciding what the fact is for each item: the builders pass it in (prechecks #29–#33, testing inventory #35, deploy checklist #36 already uses the manifest SHA).
- Posting the event and the concurrency guard (#41).
- Ticks on lines without an item marker. Mishka owns the whole section, so such lines are rewritten as before.

## Impact

- New `packages/core/src/render/checkboxes.ts`, exported from `@mishka/core`.
- `packages/core/src/render/render.ts` and the templates: checkbox items in the views gain `id` and `fact`, and the templates emit the marker. The four snapshots change.
- `packages/core/src/state/events.ts`: one new event type, and the published `schemas/audit-event.schema.json` regenerates.
