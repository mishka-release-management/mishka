# Tasks

## 1. Core

- [ ] 1.1 Add `inputText` and `signal` to `runHook` in `packages/core/src/prechecks/hooks.ts`; verify with core tests that the hook receives the exact bytes and that aborting stops a sleeping hook with "stopped"
- [ ] 1.2 Write `sampleHookInput` in `packages/core/src/prechecks/sample.ts` with an injectable git runner; verify with core tests for a normal checkout, a one-commit repo and a directory outside git, each passing `HookInputV1`

## 2. mishka hook test

- [ ] 2.1 Write `packages/cli/src/commands/hook-test.ts` with hook lookup by name, sample and recorded input, line and `--json` output, exit codes and Ctrl-C handling; register `hook test` in `program.ts`
- [ ] 2.2 Verify with CLI tests named "Run with sample input", "Run with recorded input", "Invalid hook output", "Unknown hook" and "Recorded input that breaks the contract", using Node fixture hooks

## 3. Wrap-up

- [ ] 3.1 Add changesets for `@mishka/core` and `@mishka/cli`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate mishka-hook-test --strict`; verify all pass

## Workflow follow-up

- Archive after merge, after `hook-runner-and-contract-schemas`.
