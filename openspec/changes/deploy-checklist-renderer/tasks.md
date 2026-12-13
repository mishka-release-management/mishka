# Tasks

## 1. Builder

- [x] 1.1 Write `buildDeployView` in `packages/core/src/render/deploy-checklist.ts` as design.md says; verify with tests in `packages/core/test/render/deploy-checklist.test.ts` named "Sequential and parallel steps", "Unchanged repo" and "Repo without a deploy workflow", each rendering through `renderSections("deploy", …)`

## 2. View and template

- [x] 2.1 Add `workflow` and `inputs` to `DeployView` and the deploy template in `packages/core/src/render/`; verify by regenerating the deploy snapshot and reading the diff
- [x] 2.2 Export `buildDeployView` from `packages/core/src/index.ts`; verify with `pnpm build`

## 3. Wrap-up

- [x] 3.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate deploy-checklist-renderer --strict`; verify all pass

## Workflow follow-up

- Archive after merge, after `template-rendering-and-default-templates`.
