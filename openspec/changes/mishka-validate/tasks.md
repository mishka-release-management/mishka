# Tasks

## 1. Core checks

- [x] 1.1 Record fixtures under `packages/core/test/fixtures/github/validate/` for a valid setup, a missing repo, a missing branch and a 401; verify they load in the fake-fetch helper
- [x] 1.2 Write `validateSetup` in `packages/core/src/config/validate.ts` with the three steps from design.md; verify with core tests for each fixture

## 2. mishka validate

- [x] 2.1 Write `packages/cli/src/commands/validate.ts` with line output, `--json` and exit codes; verify with the tests "Valid setup", "Broken config: a repo that does not exist", "Broken config: a source branch that is missing", "Broken config: deploy_order naming an unknown repo", "Several problems reported together", "JSON output" and "No config file"

## 3. Wrap-up

- [x] 3.1 Add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-validate`; verify all pass

## Workflow follow-up

- Archive after merge, after `mishka-init` and `add-config-loader`.
