# Proposal

Issue: #125

## Why

`mishka open` and `refresh` run each service repo's command prechecks from its `.mishka.yml`, on the release owner's machine with their token. So anyone who can merge to a service repo's source branch can change what runs there. Blaise chose to close this by design rather than with approval prompts: executable commands live only in the meta repo's `mishka.yml`, which only owners control. Service repos keep data (migration globs, env schema path) and may opt in to central prechecks by ID.

## What Changes

- **BREAKING (config v1, pre-release):** `mishka.yml` gains a top-level `prechecks` list of command hooks, each with a required `id` and an optional `repos` list. `.mishka.yml`'s `prechecks` becomes a list of central precheck IDs. A command object there is a config error that says where to move it.
- A precheck runs for a repo when its `repos` lists that repo, or when the repo's `.mishka.yml` names its ID. An unknown ID is a config error.
- Hooks run from the meta repo checkout. `--dry-run` lists each precheck's command with the repos it runs for.
- `mishka hook test <id>` finds prechecks and gates in `mishka.yml` only. Run in a service repo, it explains that hooks are defined in the meta repo.
- `mishka init` and the docs show the new shape.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `config`: central precheck definitions and data-only repo files.
- `prechecks`: which central prechecks run for a repo, and where.
- `cli`: dry run lists commands, and `hook test` reads only the central file.

## Out of scope

- Approval prompts or command pinning. They're replaced by this design.
- Gate commands, which are already central.

## Impact

- `config/schema/v1.ts` and the regenerated JSON schemas, `config/loader.ts`, `prechecks/run-hooks.ts`, `cli/commands/hook-test.ts`, `cli/commands/init.ts`, `open --dry-run` output, and `docs/design/mvp-spec.md` (updated in this PR).
