# Tasks

## 1. Adapters and client

- [x] 1.0 Create the `tools/sandbox` package (`mishka-sandbox`, private, tsup build), add `tools/*` to the workspace and the root tsconfig and vitest config, and write its small GitHub client
- [x] 1.1 Add adapter functions for org lookup, repo create and topics, rulesets, environments, Actions workflow permissions (repo and org), git blobs, trees, commits and refs, pull request create and merge, issue and pull request close, tag and branch deletion, and Projects v2; verify with recorded-fixture tests for each request shape

## 2. Blueprint

- [x] 2.1 Write `tools/sandbox/src/sandbox/blueprint.ts` and the file contents of the four repos (stacks, `ci.yml`, `deploy.yml`, `.mishka.yml`, `mishka.yml`, histories with fixed dates, seeded pull requests, Project columns)
- [x] 2.2 Test that the blueprint's mishka.yml passes `parseCentralConfig`, that deploy.yml has the environment and fail inputs and the job environment ("Demo deploy workflow"), and that seeded commit SHAs are stable across runs

## 3. Plan and apply

- [x] 3.1 Write `state.ts`, `plan.ts` and `index.ts` in `tools/sandbox/src/sandbox/`: snapshot, ordered steps, ownership and org checks, reset steps, dry run
- [x] 3.2 Build a stateful in-memory GitHub fake under `tools/sandbox/test/helpers/`
- [x] 3.3 Tests named "Repositories exist with the expected shape", "Repository settings", "Project board", "Seeded scenario", "Safe to run twice", "Release in progress is kept", "Reset to the seeded scenario", "Reset twice", "Repositories it did not create are left alone", "Not an organization" and "Dry run" (dry run sends no write request, with and without reset)

## 4. Command

- [x] 4.1 Write `tools/sandbox/src/command.ts` and `cli.ts` (`mishka-sandbox init <org>` with `--reset`, `--dry-run`, `--yes`, `--app`, `--json`) and the `mishka-sandbox` bin; nothing is added to `packages/cli`
- [x] 4.2 Tests named "Missing token scopes", "Reset needs confirmation" and "App install link", plus `--json` output and exit codes

## 5. Docs

- [x] 5.1 Write `tools/sandbox/README.md`; a test named "Walkthrough" checks the doc names each command in order: mishka-sandbox init, doctor, open 0.1.0, refresh, sync, promote prod, close

## 6. Wrap-up

- [x] 6.1 Check that `packages/` is unchanged from `develop` and that no changeset is needed, since the tool is private
- [x] 6.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test` and `openspec validate mishka-sandbox-init --strict`; verify all pass
- [ ] 6.3 First real run on the `mishka-demo` org from the maintainer's machine with `npx github:mishka-release-management/mishka-sandbox`: `--dry-run`, then init, then a rerun that writes nothing, then `--reset`

## Workflow follow-up

- Archive after merge. Close #13 and #24 as superseded once merged.
