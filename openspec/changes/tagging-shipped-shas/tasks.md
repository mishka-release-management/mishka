# Tasks

## 1. Tags

- [x] 1.1 Write `releaseTagName`, `tagShipped` and `tagRevision` in `packages/core/src/release/tags.ts`; verify with tests named "Tag changed repos", "RC tags enabled", "Custom namespace" and "Tag already on another SHA", plus a rerun that creates and posts nothing

## 2. Open

- [x] 2.1 Add the `tag-rc` operation to `mishka open`; verify with an open test with `rc_tags: true` and the dry-run operation list

## 3. Wrap-up

- [x] 3.1 Export them, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate tagging-shipped-shas --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #42 and #48 call these.
