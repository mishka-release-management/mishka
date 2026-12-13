# Tasks

## 1. Model and format

- [x] 1.1 Write the `ManifestV1` schema, `Manifest` type and `ManifestCorruptError` in `packages/core/src/state/manifest.ts`; verify with `pnpm typecheck`
- [x] 1.2 Write `serializeManifest`, `parseManifest` and `writeManifest` with the escaping from design.md; verify with tests in `packages/core/test/state/manifest.test.ts` named "Round trip", "Size limit", "Corrupt block", "Replace an existing block" and "Body without a manifest"
- [x] 1.3 Add tests for a block that appears twice, a block that fails the schema, and a repo name containing `-->`; verify each throws or round-trips as design.md says
- [x] 1.4 Export the schema, type, error and functions from `packages/core/src/index.ts`; verify with `pnpm build`
- [x] 1.5 Refuse an unclosed block in `parseManifest`, and a damaged body in `writeManifest`; verify with tests named "Unclosed block" and "Duplicate block"

## 2. Wrap-up

- [x] 2.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate manifest-model-and-hidden-block-format --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
