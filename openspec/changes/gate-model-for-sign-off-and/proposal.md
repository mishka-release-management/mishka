# Proposal

Issue: #44

## Why

An environment is done when its gates pass: named people sign off, and command checks (such as "change request approved") return `pass`. The CLI, the App and the deployment protection rule all need the same answer to "has uat passed?", worked out from the release record alone, so it must live in one evaluator in core.

## What Changes

- Add the gate model: each environment's sign-off and command gates from `mishka.yml`, each with a stable ID.
- Render a `gates:<environment>` section in the release issue: one checkbox per sign-off gate, and a status line per command gate.
- Find out who ticked a sign-off box from the issue's edit history, since GitHub records who saved each version of the body.
- Evaluate each gate as passed, waived or open. A sign-off passes only when an approver ticked it; a command gate passes when its hook returns `pass`.
- Record `gate.passed` once per gate and manifest revision, and a new `signoff.ignored` event when someone who isn't an approver ticks a box.

## Capabilities

### New Capabilities

- `gates`: the gate model and its evaluation.

### Modified Capabilities

- `audit-events`: adds `signoff.ignored`.
- `rendering`: adds the gates section to the release issue.

## Out of scope

- `promote` and `waive` commands and their approver checks (#45). This change reads waivers from existing `gate.waived` events.
- Team approvers such as `@acme/release-managers`. They need an org membership lookup and a broader token; this change matches user logins only, and reports a team approver as never matching. A follow-up issue will add teams.
- Unlocking the next environment's deploy checklist, and the deployment protection rule (#58).
- Writing the evaluation back to the issue; commands that evaluate (#45, #48, the App) render and write with #41's guard.

## Impact

- New `packages/core/src/gates/` (`model.ts`, `attribution.ts`, `evaluate.ts`), exported from `@mishka/core`.
- `packages/core/src/render/`: a `GatesView`, the gates section template and `release` layout entries; the release snapshot changes.
- `packages/core/src/state/events.ts`: one new event type; `schemas/audit-event.schema.json` regenerates.
- One new GraphQL query for an issue's edit history.
