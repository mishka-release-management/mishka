# Proposal

Issue: #112

## Why

Audit events are hidden headers in issue comments, and anyone who can comment on the release issue can post one. The gate evaluator believes a `gate.passed` or `gate.waived` whoever posted it, and a forged pass even stops a command gate's hook from running. Before Mishka gates real deploys, events must come only from authors the team chose.

Blaise chose an allow-list: only the Mishka bot and the release owners listed in `mishka.yml` are trusted, and only they can override or waive.

## What Changes

- Add `release.owners` to `mishka.yml`: the GitHub logins (or `@login`) who run releases.
- Read events only from comments by a trusted author: the App's bot login in App mode, or a release owner. Comments by anyone else that hold an event header are ignored, and each one is reported as a warning naming the comment.
- A `gate.waived` counts only when an owner made it: either an owner posted it, or the bot posted it with an `actor` who is an owner.
- Commands that post events refuse to run in self-managed mode when the token's user isn't an owner, so their events wouldn't be ignored later.
- `mishka validate` warns when `release.owners` is missing, because then only the bot is trusted.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `audit-events`: events are read only from trusted authors.
- `config`: adds `release.owners`.

## Out of scope

- Team owners (`@org/team`); #113 covers teams for approvers and can cover owners too.
- Slash-command permission checks in the App (#54), which will use the same owners list.

## Impact

- `packages/core/src/config/schema/v1.ts` (`release.owners`) and the published config schema.
- `packages/core/src/state/events.ts`: `readEvents` and `readIssueEvents` take the trust settings and return ignored comments too.
- `packages/core/src/gates/evaluate.ts`: the waiver rule.
- Callers: `release/status.ts`, the CLI `log` and `status` commands, and the CLI's event-writing guard.
