# Design

## Context

#27 gives section markers and `writeSection`. #28 renders sections from views through Mustache, with a markdown escape and a `CodeSpan` type, so a value can never start a line. #36 noted that the Deploy body can hold `<!--` inside a code span, so item parsing must anchor to Mishka's own line format. #26 gives the audit event union and its comment renderer.

## Goals / Non-Goals

**Goals:**

- A tick on an unchanged fact is never lost, proven by a property test.
- Every lost tick is explained in the audit trail.

**Non-Goals:**

- Choosing facts, posting events, concurrency (see proposal).

## Decisions

### Item marker

A checkbox line Mishka renders is:

```markdown
- [ ] <!-- mishka:item <item-id> <fingerprint> --> visible text
```

- `item-id` follows the section ID grammar from #27, such as `precheck:api:migrations`, `deploy:uat:api` or `testing:web:pr-14`.
- `fingerprint` is the first 12 hex characters of the SHA-256 of the item's fact string. The fact stays out of the body; only its fingerprint is stored.
- The reader matches only lines of the form `^(\s*)[-*+] \[( |x|X)\] <!-- mishka:item (<id>) ([0-9a-f]{12}) -->`. A marker anywhere else on a line, such as inside a code span or a PR title, is not an item. Because #28's escape turns `<` in values into `&lt;`, a value can't produce this line anyway, but the anchor is the rule.

### Views

Each checkbox item in a view gains `id` and `fact`:

- Prechecks: manual items. The builder passes the fact, such as the sorted migration file list.
- Deploy: each non-skipped repo. ID `deploy:<env>:<repo>`, fact = the manifest SHA, so a new revision unticks the deploy box.
- Testing: each PR. ID `testing:<repo>:pr-<number>`, fact = the PR number.

`render.ts` computes the fingerprint and passes it to the template. The templates write the marker right after the box. #28's four snapshots are regenerated.

### Merge, in `packages/core/src/render/checkboxes.ts`

- `readItems(content): Map<id, { checked, fingerprint, text }>`.
- `mergeCheckboxState(oldContent, newContent): { content, reset: Item[], removed: Item[] }`:
  - An item ticked in the old content, with the same ID and fingerprint in the new content, is ticked in the result.
  - Same ID, different fingerprint, ticked before: left unticked, added to `reset`.
  - Ticked before, missing now: added to `removed`.
  - Unticked items are never reported. Nothing outside item lines changes.
- `rerenderSection(body, id, newContent, { order, at, actor? }): { body, event? }` reads the current section with `readSection`, merges, writes with `writeSection`, and returns a `checklist.changed` event when `reset` or `removed` is not empty. A section that doesn't exist yet is written as rendered.

### Audit event

`checklist.changed` is added to #26's union: `section`, `reset: { item, text }[]`, `removed: { item, text }[]`, where at least one list is not empty. `text` is the item's visible text before the change, trimmed to 200 characters. Prose example: "In **precheck:api**, 1 ticked item was reset because what it checks changed: Migrations reviewed (1 file). 1 ticked item was removed: #14 Add payment retries." The published audit-event schema regenerates.

### Property test

fast-check generates a list of items with random IDs, facts and ticks, renders a section, applies the ticks as a person would (replace `[ ]` with `[x]`), then re-renders with some facts changed and some items removed or added. It asserts that every ticked item with an unchanged fact is ticked after the merge, and that `reset` and `removed` list exactly the ticked items that changed or went. 1,000 runs.

## Risks / Trade-offs

- [A person edits an item's visible text] → The marker still carries the ID, so the tick is kept; the text is regenerated.
- [A person deletes a marker] → That line is no longer an item and is rewritten; the tick is lost without an event. Acceptable: deleting hidden markers is outside normal use.
- [Fingerprint collisions] → 48 bits per item; not a practical concern.
