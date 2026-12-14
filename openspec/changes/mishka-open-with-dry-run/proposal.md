# Proposal

Issue: #37

## Why

`mishka open` is where a release starts. It freezes one SHA per repo, runs the prechecks, builds the testing inventory and writes the whole release record to GitHub, and it has to be previewable and safe to rerun after a failure.

## What Changes

- Add `mishka open <version>` with `--dry-run`, `--resume` and `--json`.
- Split it into a read-only plan phase (freeze SHAs, built-in prechecks, testing inventory) and a write phase of named, resumable operations: the parent issue, the opening events, command-hook prechecks, the three sub-issues, and linking them on the parent.
- Run each repo's command-hook prechecks (`.mishka.yml` `prechecks`) with the hook contract, and render their results through the prechecks template, with item markers for manual results.
- Add an optional `details` (markdown) to `precheck.result`, holding a hook's details or a failed runner's stderr. Cap every event comment below GitHub's 65,536-character limit.
- Ctrl-C stops running hooks' process groups and exits 130. `--resume` picks up where it stopped.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `release-lifecycle`: adds `mishka open`.
- `audit-events`: `precheck.result` gains `details`, and event comments are size-capped.

## Out of scope

- The App's slash-command and issue-form front doors (#54).
- `refresh` (#42), gates on the first environment (#45 renders them; open renders the gates section as #44 defined it), tagging RCs.
- Fetching service repos to run their hook scripts. Hooks run from the current directory, in the caller's environment, as the MVP spec says.

## Impact

- New `packages/core/src/release/open.ts` (plan and operations) and `packages/cli/src/commands/open.ts`.
- New `getBranchHead` in `github/adapters/repos.ts`.
- `state/events.ts` (`details`, size cap) and the published audit-event schema.
