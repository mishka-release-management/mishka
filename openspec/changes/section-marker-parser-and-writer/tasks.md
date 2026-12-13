# Tasks

## 1. Parser

- [x] 1.1 Add `fast-check` as a dev dependency of `@mishka/core`; verify with `pnpm install` and `pnpm build`
- [x] 1.2 Write `parseSections`, `readSection` and `DamagedSectionError` in `packages/core/src/render/sections.ts` with the grammar in design.md; verify with tests in `packages/core/test/render/sections.test.ts` for an end with no begin, a duplicate ID and nested sections

## 2. Writer

- [x] 2.1 Write `writeSection` with in-place replacement, insertion by `order` and line-ending detection; verify with tests named "Replace one section", "Section missing", "Damaged markers" and "Windows line endings"
- [x] 2.2 Write the fast-check property test with 1,000 runs; verify with a test named "Property test"
- [x] 2.3 Export the functions, types and error from `packages/core/src/index.ts`; verify with `pnpm build`

## 3. Wrap-up

- [x] 3.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate section-marker-parser-and-writer --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
