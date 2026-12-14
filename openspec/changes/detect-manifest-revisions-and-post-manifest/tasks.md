# Tasks

## 1. Revisions

- [ ] 1.1 Write `reviseManifest` in `packages/core/src/release/revise.ts`; verify with tests named "A fix lands on one repo", "Nothing moved" and "Unchanged repo gets a fix", plus a guard retry where another refresh wrote first, using a fake GitHub

## 2. Wrap-up

- [ ] 2.1 Export it, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate detect-manifest-revisions-and-post-manifest --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #40 and #42 build on it.
