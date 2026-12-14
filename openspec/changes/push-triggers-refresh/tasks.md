# Tasks

## 1. Workspace

- [x] 1.1 Write `workspace.ts` and add `sha` to the runtime's `load` result if it isn't there; verify with tests named "Hook runs from the snapshot", "Secrets are not passed to hooks", "Hooks turned off" and "Hooks are off by default", plus a tarball with a `../` path being refused

## 2. Handler

- [x] 2.1 Write `handlers/push.ts` and register it; verify with tests named "Push to a release source branch", "Push to an unrelated branch" and "Config change in the meta repo", end to end through the signed server with a fake GitHub, and a repeat delivery writing nothing

## 3. Wrap-up

- [x] 3.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate push-triggers-refresh --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #54, #55 and #59 reuse the workspace.
