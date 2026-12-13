# Tasks

## 1. Contract

- [ ] 1.1 Write `HookInputV1`, `HookResultV1` and their types in `packages/core/src/prechecks/contract.ts`, using `FullSha` for `base` and `head`; verify with `pnpm typecheck`
- [ ] 1.2 Generate `schemas/hook-input.schema.json` and `schemas/hook-result.schema.json` from `generate-schemas.ts` and extend the schema test; verify with `pnpm schemas` showing no diff

## 2. Runner

- [ ] 2.1 Add Node fixture hooks under `packages/core/test/fixtures/hooks/` that pass, print "ok", sleep, return manual, exit 3 after a valid result, and read `MISHKA_HOOK_INPUT`; verify each runs with `node`
- [ ] 2.2 Write `runHook` in `packages/core/src/prechecks/hooks.ts` with the input file, stdin, output caps, timeout with process-group kill and the outcome rules in design.md; verify with tests in `packages/core/test/prechecks/hooks.test.ts` named "Invalid output", "Timeout", "Non-zero exit" and "Input file"
- [ ] 2.3 Write `hookEvent` and `hookChecklistLine`; verify with tests named "Passing hook" (stdin parsed by `HookInputV1`, event status and summary) and "Manual status"
- [ ] 2.4 Export the schemas, types and functions from `packages/core/src/index.ts`; verify with `pnpm build`

## 3. Wrap-up

- [ ] 3.1 Add a changeset for `@mishka/core`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate hook-runner-and-contract-schemas --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
