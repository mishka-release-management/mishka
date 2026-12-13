# Tasks

## 1. Setup

- [ ] 1.1 Add `zod` (v4) and `yaml` to `packages/core` and verify `pnpm install` and `pnpm build` succeed
- [ ] 1.2 Add the MVP spec's example `mishka.yml` and `.mishka.yml` to `packages/core/test/fixtures/config/` and verify they match the spec text

## 2. Schemas and parsing

- [ ] 2.1 Write `CentralConfigV1` and `RepoConfigV1` in `packages/core/src/config/schema/v1.ts` with strict objects, the gate union, `deploy_order` groups and the optional `id`, `timeout` and repo-level `deploy` keys from design.md; verify `pnpm typecheck` passes
- [ ] 2.2 Write `ConfigError` and the zod issue formatter in `errors.ts`, so each error names the file, the key path and the key; verify with the strict-key tests in 2.5
- [ ] 2.3 Write `parseCentralConfig` and `parseRepoConfig` in `parse.ts`, checking `version` before the schema; verify with the version tests in 2.5
- [ ] 2.4 Add the cross-field refinement for unique repo and environment names and known `deploy_order` entries; verify with the deploy-order tests in 2.5
- [ ] 2.5 Add one vitest test per scenario in `packages/core/test/config/*.test.ts` (vitest only collects `packages/*/test/**`), each name containing the scenario title: "Valid central config", "Valid repo config", "Unsupported version", "Missing version", "Unknown top-level key", "Unknown nested key", "Parallel deploy group", "Unknown repo in deploy order", "Unknown gate type", "Duplicate repo name"; verify `pnpm test` passes
- [ ] 2.6 Export the parse functions, error type and config types from `@mishka/core` and verify the cli package can import them with `pnpm build`

## 3. JSON Schemas

- [ ] 3.1 Write `packages/core/scripts/generate-schemas.ts` and the root `pnpm schemas` script that writes `schemas/mishka.schema.json` and `schemas/mishka-repo.schema.json`; verify both files are written
- [ ] 3.2 Add the test "JSON Schema generation", which validates both spec example fixtures against the generated JSON Schemas with a JSON Schema validator (dev dependency only); verify it passes
- [ ] 3.3 Add the test "JSON Schemas are up to date", which regenerates in memory and compares with the committed files; verify it fails after a deliberate schema change without regenerating, then passes after `pnpm schemas`
- [ ] 3.4 Commit the generated schemas and add a short note to `schemas/README.md` saying they are generated and how editors use them via `# yaml-language-server: $schema=`

## 4. Wrap-up

- [ ] 4.1 Add a changeset for `@mishka/core` if changesets (#11) has landed; otherwise note in the pull request that it is pending
- [ ] 4.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate add-config-schema-v1` and verify all pass

## Workflow follow-up

- After the maintainer merges, run `/openspec-archive-change add-config-schema-v1` so `openspec/specs/config/spec.md` is created.
