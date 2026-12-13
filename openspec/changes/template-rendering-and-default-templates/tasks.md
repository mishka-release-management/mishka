# Tasks

## 1. Engine

- [ ] 1.1 Add `mustache` and `@types/mustache` to `@mishka/core`; verify with `pnpm install` and `pnpm build`
- [ ] 1.2 Write the view model types, `renderSections`, `renderIssueBody` and `sectionOrder` in `packages/core/src/render/render.ts`; verify with `pnpm typecheck`

## 2. Default templates

- [ ] 2.1 Write the frame and section templates for release, prechecks, deploy and testing in `packages/core/src/render/templates/`, with the sections in design.md; verify with a test named "Default templates render" that uses `toMatchFileSnapshot` with the three-repo fixture
- [ ] 2.2 Verify escaping and logic-lessness with tests named "Templates cannot run code" and "Values cannot add markers"
- [ ] 2.3 Verify re-rendering with a test named "Re-render one section"
- [ ] 2.4 Export the types and functions from `packages/core/src/index.ts`; verify with `pnpm build`

## 3. Wrap-up

- [ ] 3.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate template-rendering-and-default-templates --strict`; verify all pass

## Workflow follow-up

- Archive after merge, after `section-marker-parser-and-writer`.
