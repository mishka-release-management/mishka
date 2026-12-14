# Design

## Context

- **Prechecks today.** `RepoConfigV1.prechecks` holds command objects (#33). The loader copies them onto `ResolvedRepo` (#15). `runRepoHooks` runs them with `cwd`, which is the meta repo checkout when `open` and `refresh` run at its root (#37, #40, #42).
- **Gates.** Gate commands already live in `mishka.yml`, under `environments[].gates`.
- **Blaise's decision.** Commands are central only, and service repos opt in by ID. This replaces #125's approval-prompt plan.

## Goals / Non-Goals

**Goals:**

- No byte of an executed command comes from a service repo.
- One place to audit what runs.

**Non-Goals:**

- See proposal.

## Decisions

### Schema

`CentralConfigV1.prechecks?: Array<{ id: slug; type: 'command'; run; label; timeout?; repos?: string[] }>`:

- IDs are unique.
- Each entry in `repos` must name a repo in `repos[].name`. A config error names any that don't.

`RepoConfigV1.prechecks?: string[]` holds IDs.

A legacy object entry fails with a custom zod message: "prechecks in .mishka.yml lists precheck IDs; move this command to the meta repo's mishka.yml under prechecks and list its id here". Mishka is unreleased, so there's no migration shim.

### Resolution

The loader resolves `ResolvedRepo.prechecks` to the central precheck objects that apply: those whose `repos` names the repo, plus the IDs the repo lists, deduplicated in central order. An unknown ID → `ConfigError` with the repo's file. `runRepoHooks` is unchanged apart from taking the resolved objects. Hooks run with `cwd` = the meta repo checkout. The hook input still describes the service repo (`repo`, `base`, `head`, `changed_files`).

### Dry run and hook test

- **Dry run.** The `open --dry-run` plan, in both text and JSON, adds `prechecks: [{ id, label, run, repos }]`, restricted to changed repos.
- **`hook test`.** It reads prechecks and gates from `mishka.yml` only, and finds a precheck by its `id`. With no `mishka.yml` in the directory, it fails with exit 1: "Hooks are defined in the meta repo's mishka.yml; run this from the meta repo."

### Init and docs

`mishka init` writes a commented `prechecks:` example in `mishka.yml`, and none in `.mishka.yml`. The MVP spec is updated in this PR: the config examples and the hook rules.

## Risks / Trade-offs

- [Hook scripts now live in the meta repo, not next to the service code] → A hook can still read the service repo through the hook input and the GitHub API, and teams ask the owner to add or change a precheck. That is the intended control point.
