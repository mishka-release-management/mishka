# Tasks

## 1. Build

- [x] 1.1 Add the `gitExec` helper with PATH-only resolution; verify with a test named "Planted git.exe"
- [x] 1.2 Route every git call through it and add a guard against new direct calls; verify with the existing remote, compare-checkout and env-file tests

## 2. Wrap-up

- [x] 2.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate safe-executable-lookup --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
