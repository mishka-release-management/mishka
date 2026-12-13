# Design

## Context

The workspace scaffold (#9) gives us `packages/core`, `packages/cli` and `packages/app` with shared TypeScript config, tsup builds and vitest. Nothing reads config yet. The MVP spec's Configuration section is the source for every key; see proposal.md for why this comes first.

## Goals / Non-Goals

**Goals:**

- One zod schema per file is the only definition of the config shape. Types, runtime validation and JSON Schema all come from it.
- Errors a person can act on: the key, its path and the file, never a raw zod dump.

**Non-Goals:**

- Loading files from disk or GitHub, and merging the two files (#15). The functions here take a YAML string and a file label, so the loader can call them for either source.
- Semantic checks that need GitHub, such as whether a repo or branch exists (#22).

## Decisions

### Everything lives in `packages/core/src/config/`

All of this is core logic, so per the repo rules it lives in core and the CLI and App only call it. Planned files:

- `schema/v1.ts`: the zod schemas `CentralConfigV1` and `RepoConfigV1` and their inferred types.
- `parse.ts`: `parseCentralConfig(text, file)` and `parseRepoConfig(text, file)`.
- `errors.ts`: a `ConfigError` with `file`, `path` and `message`, and the formatter from zod issues to it.
- `index.ts`: the public exports, re-exported from `@mishka/core`.

The `pnpm schemas` generator is a small script in `packages/core/scripts/generate-schemas.ts`, run by a root `schemas` script. It writes to the repo-level `schemas/` folder named in `.claude/CLAUDE.md`.

### zod v4 with its built-in JSON Schema output

zod 4 ships `z.toJSONSchema()`, so we don't need `zod-to-json-schema`. We target JSON Schema draft 2020-12, which the YAML language server supports. Each generated file carries a `$id` on the repo's `main` branch so users can point their editor at it with `# yaml-language-server: $schema=...`.

Alternative considered: hand-written JSON Schema with ajv for validation. Rejected because two definitions drift, and the issue asks for zod as the source.

### Version is checked before the schema

`parse*` reads the YAML, then reads `version` on its own. A missing `version` fails as a missing key. A number other than 1 fails with the exact message from the spec. Only then does the v1 schema run. Each version gets its own module (`schema/v1.ts`), and a small table maps version numbers to schemas, so v2 later is an added entry, not an edit to v1.

### Strict objects everywhere

Every object uses `z.strictObject`, so unknown keys fail at any depth, as the spec and the issue require. The error formatter turns zod's `unrecognized_keys` issue into "Unknown key "migratons" at hooks in .mishka.yml".

### Cross-field checks as a refinement on the central schema

A `superRefine` on `CentralConfigV1` checks that repo names and environment names are unique and that every name in `deploy_order` is a declared repo. These checks need no network, so they belong here rather than in `validate`. Refinements don't appear in JSON Schema, so editors won't flag them; the parser will.

### Shape decisions not spelled out in the MVP spec

- **Gate `id`.** Slash commands waive a gate by id (`/mishka waive cr-approved`), but the spec's example gates have no `id`. We add an optional `id` (kebab-case) to both gate types now, because adding a key later is a format change. The default when it's omitted is left to the gate model (#44).
- **Command `timeout`.** The hook contract says the timeout is configurable per hook. Command gates and command prechecks take an optional `timeout` in seconds; the 120-second default is applied by the hook runner (#33), not by the schema.
- **`deploy` in `.mishka.yml`.** The loader issue (#15) has a scenario where a repo file sets a deploy workflow and the central file overrides it with a warning. So `RepoConfigV1` accepts an optional `deploy` block with the same shape as the central one. Without this, that scenario would fail as an unknown key instead.
- **`repo`** must match `owner/name`. **`deploy.inputs`** is a map of strings, where `{environment}` is a placeholder filled in at deploy time.

### Fixtures

The two example files from the MVP spec go in `packages/core/test/fixtures/config/` as `mishka.yml` and `.mishka.yml`, plus one broken file per failure scenario. The tests and the JSON Schema check both read these, so the spec examples stay valid as the schema grows.

## Risks / Trade-offs

- [Strict keys reject typos but also reject harmless extra keys, such as comments written as keys] → This is what the spec asks for. The error names the key and file so the fix is obvious.
- [JSON Schema can't express the cross-field checks] → Editors catch shape errors; `mishka validate` catches the rest. The tests cover both.
- [Adding `id`, `timeout` and repo-level `deploy` widens the v1 contract before the features that use them exist] → All three are optional. Adding them now avoids a breaking format change later, and the maintainer reviews them here.
- There is no backwards-compatibility scenario because this is the first config version. The "Unsupported version" scenario is the forward-compatibility guard, and later format changes must add backwards-compatibility scenarios.
