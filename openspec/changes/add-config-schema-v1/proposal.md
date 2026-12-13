# Proposal

Issue: #14

## Why

Mishka reads two config files, `mishka.yml` in the meta repo and an optional `.mishka.yml` in each service repo. Every later command (`init`, `validate`, `open`, the App handlers) needs to trust their shape, and editors need a JSON Schema to autocomplete them. One versioned zod schema per file gives us both from a single source of truth. It comes first in M1 because the loader (#15), `mishka init` (#21) and `mishka validate` (#22) all build on it.

## What Changes

- Add version 1 schemas for `mishka.yml` (central) and `.mishka.yml` (per repo), covering every key in the MVP spec's examples: `release`, `environments` with `signoff` and `command` gates, `repos` with `deploy`, `deploy_order` with parallel groups, `testing`, and the per-repo `hooks` and `prechecks`.
- Add a parse function for each file that checks `version` first and fails with a clear message for any version other than 1, then validates the rest and returns typed config.
- Reject unknown keys at every level, as the spec requires.
- Check cross-references inside `mishka.yml`: every name in `deploy_order` is a declared repo, and repo and environment names are unique.
- Add `pnpm schemas`, which writes `schemas/mishka.schema.json` and `schemas/mishka-repo.schema.json` from the zod schemas.
- Add the spec's two example files as fixtures, used by tests and by the JSON Schema check.

## Capabilities

### New Capabilities

- `config`: the shape, versioning and validation of Mishka's config files, and the JSON Schemas published for editors.

### Modified Capabilities

None.

## Out of scope

- Reading files from GitHub, and merging central and per-repo config with precedence rules. That is #15, which builds on these schemas.
- The `mishka validate` command and its access and branch checks (#22), and `mishka init` scaffolding (#21).
- Gate evaluation, waivers and hook execution (#33, #44). This change only defines how gates and hooks are written in config.
- Config version 2 or any migration path. Version 1 is the only supported version.

## Impact

- New code in `packages/core/src/config/`; nothing in `packages/cli` or `packages/app`.
- New dependencies in `packages/core`: `zod` (v4, which generates JSON Schema natively) and `yaml`.
- New generated files under `schemas/`, which are never edited by hand.
- New root script `pnpm schemas`.
- The config format becomes a user-facing contract from here on: later changes to it need backwards-compatibility scenarios.
