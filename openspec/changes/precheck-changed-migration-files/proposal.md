# Proposal

Issue: #31

## Why

A database migration is the change most likely to need care at deploy time. Prechecks should list every migration file in the release so that someone confirms it's safe.

## What Changes

- Add the built-in `migrations` check. It matches the release's changed files against the repo's `hooks.migrations` globs from `.mishka.yml` and lists the matches as an unticked "Migrations reviewed" item.
- A repo with no migrations path configured gets a manual "Check for migrations" item instead.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `prechecks`: adds the migrations check.

## Out of scope

- Reading or analysing migration contents.

## Impact

- New `packages/core/src/prechecks/builtin/migrations.ts`, added to `BUILTIN_PRECHECKS`. Builds on #29. It uses Node's `path.matchesGlob`, so no new dependency.
