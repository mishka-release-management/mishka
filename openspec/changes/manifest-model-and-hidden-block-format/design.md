# Design

## Context

The MVP spec fixes the block's shape:

```markdown
<!-- mishka:manifest {"v":1,"rev":2,"env":"uat","repos":{"api":{"sha":"def456","status":"changed"},"web":{"sha":"9ab1c2","status":"unchanged"}}} -->
```

It stores SHAs and statuses only; details go in comments, because an issue body is capped at about 65,000 characters. The spec puts this under `core/state/`.

## Goals / Non-Goals

**Goals:**

- Exact round trip, including repo order.
- A loud, specific error when the block is damaged, naming the issue.
- Writing never touches text outside the block.

**Non-Goals:**

- Choosing SHAs, revisions or statuses (#37, #39).
- Recovering a lost manifest.

## Decisions

### Model, in `packages/core/src/state/manifest.ts`

A zod schema `ManifestV1` and its type `Manifest`:

- `v`: literal `1`.
- `rev`: positive integer.
- `env`: non-empty string, the environment the release is currently in.
- `repos`: a record keyed by the repo's `name` from `mishka.yml`, each `{ sha, status }`, where `sha` is a full 40-character hex SHA and `status` is `"changed"` or `"unchanged"`.

Full SHAs, not short ones, so tags and deploy checks compare exactly. Fifty repos at about 75 characters each is under 4,000 characters, well inside the 8,000 the issue sets.

### Functions

- `serializeManifest(manifest): string` returns the one-line block.
- `parseManifest(body, issue: IssueRef): Manifest | null` returns `null` when the body has no block, and throws `ManifestCorruptError` when the block is not valid JSON, fails the schema, is not closed, or appears more than once. The message reads `manifest corrupt in acme/meta#12: <reason>`, and the error carries the `IssueRef`.
- `writeManifest(body, manifest, issue: IssueRef): string` runs `parseManifest` on the body first, so it throws the same `ManifestCorruptError` and writes nothing into a damaged body. Otherwise it replaces the existing block in place, or puts the block on the first line of a body that has none, followed by a blank line. Everything else is kept byte for byte.

### Escaping

A repo name or environment is free text and could contain `-->`, which would end the HTML comment early. The serializer writes `<` and `>` in the JSON as `\u003c` and `\u003e`. `JSON.parse` turns them back, so the round trip still holds, and the block can never close early.

### Finding the block

One regular expression matches `<!-- mishka:manifest ` up to the next ` -->` on the same line. Because of the escaping above, a well-formed block never contains `-->`. Two matches is a corrupt body, not a choice of which to trust.

The number of `<!-- mishka:manifest` openings must equal the number of matches. An opening left over is a block that was cut off or split across lines, and reading it as missing would let a write add a second manifest, so it fails with "the block is not closed". The escaping keeps the opening out of the JSON.

### Key order

The serializer writes `v`, `rev`, `env`, `repos` in that order and keeps repo order as given, so a rewrite with no changes produces the same text. Callers pass repos in `mishka.yml` order.

## Risks / Trade-offs

- [A human edits or deletes the hidden block] → Parsing fails loudly with the issue named. Rebuilding from audit events is a later issue.
- [Status may need more values later, such as `skipped`] → `v` lets a later format add them without guessing.
