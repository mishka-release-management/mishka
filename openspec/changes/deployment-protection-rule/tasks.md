# Tasks

## 1. Decision

- [x] 1.1 Write `protectionDecision` in `packages/core/src/release/protection.ts`; verify with unit tests for each rule, including case-insensitive environment names and an unknown environment

## 2. Handler

- [x] 2.1 Write `handlers/protection.ts` and register `deployment_protection_rule`/`requested`; verify with tests named "Gates open", "Gates passed", "SHA outside the manifest", "No open release" and "First environment", end to end through the signed server, with a fake GitHub capturing the callback body

## 3. Wrap-up

- [x] 3.1 Add changesets for core and app, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate deployment-protection-rule --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #60 documents enabling the rule.
