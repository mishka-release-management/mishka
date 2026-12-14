# Design

## Context

- The CLI finds the meta repo from `origin` (`requireMetaRepo`) and reads the config with the local reader.
- Hooks run with `cwd` set to the checkout (#125).
- Writing commands already call `requireOwner`.

## Goals / Non-Goals

**Goals:**

- Commands only ever run from the owner-reviewed default branch.

**Non-Goals:**

- See proposal.

## Decisions

### `requireReviewedConfig`

It runs after `requireOwner`, before any write:

1. The working tree is clean: `git status --porcelain` is empty, ignoring untracked files outside the repo root config and the `scripts/` folder. Simplest rule: no changes at all except untracked files.
2. `HEAD` is on the default branch, from `GET /repos/{meta}` → `default_branch`.
3. `HEAD`'s sha equals GitHub's branch head (`GET /repos/{meta}/branches/{branch}`).

Any failure throws `UsageError` (exit 1) with the matching message from the scenarios. For `--dry-run` and read-only commands, the same check prints a warning instead.

### Override

`--allow-unreviewed-config` turns the error into a warning. The events the command posts gain the prose line "Ran with unreviewed config at <sha>". The schema doesn't change; this is free text.

## Risks / Trade-offs

- [Owners testing config changes locally] → `--dry-run` and the override cover it.
