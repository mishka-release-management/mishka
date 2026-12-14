# Design

## Context

The built-in precheck engine from #29 (`prechecks/builtin/`): a `BuiltinPrecheck` gets a `PrecheckContext` with the client, the resolved repo, the frozen source `sha` and one `comparison` of the target branch against that SHA (complete files, merge base, commits ahead). It returns items `{ check, label, status, summary, fact?, url? }` and optional extra events. The engine records a `precheck.result` per item, turns a thrown error into a failed item, and gives manual items the ID `precheck:<repo>:<check>`. This change adds one file and one entry to `BUILTIN_PRECHECKS`, in the order commits, backmerge, migrations, env.

`.mishka.yml` in a service repo may set `hooks.migrations`, a list of globs such as `db/migrations/**`.

## Goals / Non-Goals

**Goals:**

- No migration slips through unreviewed.

**Non-Goals:**

- See proposal.

## Decisions

### The check, in `prechecks/builtin/migrations.ts`

Check `migrations`, `runsWhenUnchanged: false`.

- No `hooks.migrations`: status `manual`, label "Check for migrations", summary "No migrations path is configured in .mishka.yml", fact `"unconfigured"`.
- Globs are normalised first: a trailing `/` becomes `/**`, and a leading `./` is dropped. A glob that still starts with `/` would match nothing, so the item is `fail`, label "Migrations", with a summary saying that globs are relative to the repo root and naming the glob. No files are matched in that case.
- An empty list counts as not configured.
- Otherwise, match each changed file's `path` (and `previousPath` for a rename) against every glob with `path.posix.matchesGlob`. Removed files count, because deleting a migration matters too.
- No matches: status `pass`, label "Migrations", summary "No migration changes".
- Matches: status `manual`, label "Migrations reviewed", summary "N file(s): " followed by the paths as code spans, sorted, at most 20 and then "and N more". Each path is suffixed " (removed)" or " (renamed from x)" where that applies. `fact` is the sorted list of `status:path`, so any new or changed migration unticks the box.

## Risks / Trade-offs

- [`matchesGlob` semantics] → Node's glob is the one the docs describe for `.mishka.yml`. A test covers `**` and `*`.
