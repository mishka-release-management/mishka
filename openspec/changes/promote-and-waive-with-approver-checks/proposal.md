# Proposal

Issue: #45

## Why

Moving a release to the next environment and overriding a gate are deliberate, recorded actions. Promotion must only happen once the current environment's gates have passed or been waived, and only a release owner may waive, with a reason (Blaise's decision in #112).

## What Changes

- Add `mishka promote <env>`. It finds the open release, checks that `<env>` is the next environment, and evaluates the current environment's gates, running command gates. If any gate is open it exits 1 and lists them with their owners. Otherwise it posts `gate.passed` for each newly passed gate, moves the manifest to `<env>`, writes that environment's gates section on the release issue, and unlocks its section of the Deploy sub-issue.
- Add `mishka waive <gate> --reason <text>`. A release owner can waive a gate of the current environment (or `--env`). It posts `gate.waived` with the owner as actor and the reason, and updates the gates section.
- The Deploy sub-issue shows environments after the current one as locked until it's promoted.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `gates`: adds promote and waive.
- `rendering`: deploy environments after the current one render locked.

## Out of scope

- Slash-command versions (#54) and the protection rule (#58).
- Team owners (#113, #122).

## Impact

- New `packages/core/src/release/promote.ts` and `packages/core/src/release/waive.ts`, plus CLI commands `promote` and `waive`.
- `render/deploy-checklist.ts` and the deploy template: a `locked` flag per environment.
