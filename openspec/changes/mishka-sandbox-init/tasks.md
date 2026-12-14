# Tasks

## 1. Core adapters

- [x] 1.1 Add adapter functions for org lookup, repo create and topics, rulesets, environments, Actions workflow permissions (repo and org), git blobs, trees, commits and refs, pull request create and merge, issue and pull request close, tag and branch deletion, and Projects v2; verify with recorded-fixture tests for each request shape

## 2. Blueprint

- [x] 2.1 Write `packages/core/src/sandbox/blueprint.ts` and the file contents of the four repos (stacks, `ci.yml`, `deploy.yml`, `.mishka.yml`, `mishka.yml`, histories with fixed dates, seeded pull requests, Project columns)
- [x] 2.2 Test that the blueprint's mishka.yml passes `parseCentralConfig`, that deploy.yml has the environment and fail inputs and the job environment ("Demo deploy workflow"), and that seeded commit SHAs are stable across runs

## 3. Plan and apply

- [x] 3.1 Write `state.ts`, `plan.ts` and `index.ts` in `packages/core/src/sandbox/`: snapshot, ordered steps, ownership and org checks, reset steps, dry run
- [x] 3.2 Build a stateful in-memory GitHub fake under `packages/core/test/helpers/`
- [x] 3.3 Tests named "Repositories exist with the expected shape", "Repository settings", "Project board", "Seeded scenario", "Safe to run twice", "Release in progress is kept", "Reset to the seeded scenario", "Reset twice", "Repositories it did not create are left alone", "Not an organization" and "Dry run" (dry run sends no write request, with and without reset)

## 4. CLI

- [x] 4.1 Write `packages/cli/src/commands/sandbox.ts` (`sandbox init <org>` with `--reset`, `--dry-run`, `--yes`, `--app`, `--json`) and register it in `program.ts`
- [x] 4.2 Tests named "Missing token scopes", "Reset needs confirmation" and "App install link", plus `--json` output and exit codes

## 5. Docs

- [x] 5.1 Write `docs/sandbox.md` and link it from the README; a test named "Walkthrough" checks the doc names each command in order: sandbox init, doctor, open 0.1.0, refresh, sync, promote prod, close

## 6. Wrap-up

- [x] 6.1 Add changesets for `@mishka/core` and `@mishka/cli`
- [ ] 6.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-sandbox-init --strict`; verify all pass
- [ ] 6.3 First real run on the `mishka-demo` org from the maintainer's machine: `--dry-run`, then init, then a rerun that writes nothing, then `--reset`

## Workflow follow-up

- Archive after merge. Close #13 and #24 as superseded once merged.
