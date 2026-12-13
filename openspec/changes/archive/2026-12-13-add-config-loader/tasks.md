# Tasks

## 1. Loader

- [x] 1.1 Define `ConfigReader`, `ResolvedConfig`, `ResolvedRepo`, `ConfigWarning` and `ConfigLoadError` in `packages/core/src/config/`; verify `pnpm typecheck` passes
- [x] 1.2 Write the local reader in `readers/local.ts` and add fixtures under `packages/core/test/fixtures/config/loader/` for each scenario; verify a smoke test reads them
- [x] 1.3 Write `loadConfig` with the explicit merge table, warnings and collected errors from design.md; verify with the tests in 1.4
- [x] 1.4 Add tests in `packages/core/test/config/loader.test.ts` whose names contain "Repo file supplies repo facts", "Central file wins on conflict", "Repo file fills a key the central file leaves out", "Unknown keys are errors", "Missing repo file" and "Several broken repo files"; verify `pnpm test` passes

## 2. GitHub reader

- [x] 2.1 Write `readers/github.ts` on the #16 client, reading `.mishka.yml` at the repo's source ref and returning `null` on 404; verify with recorded contents fixtures and the test "Repo file read from the source branch"
- [x] 2.2 Export `loadConfig`, both readers and the types from `@mishka/core`; verify `pnpm build` passes

## 3. Wrap-up

- [x] 3.1 Add a changeset for `@mishka/core` if changesets (#11) has landed
- [x] 3.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate add-config-loader`, and verify all pass

## Workflow follow-up

- Archive `add-config-schema-v1` before this change, then archive this one after merge.
