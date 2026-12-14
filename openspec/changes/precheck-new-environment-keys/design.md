# Design

## Context

The built-in precheck engine from #29 (`prechecks/builtin/`): a `BuiltinPrecheck` gets a `PrecheckContext` with the client, the resolved repo, the frozen source `sha` and one `comparison` of the target branch against that SHA (complete files, merge base, commits ahead). It returns items `{ check, label, status, summary, fact?, url? }` and optional extra events. The engine records a `precheck.result` per item, turns a thrown error into a failed item, and gives manual items the ID `precheck:<repo>:<check>`. This change adds one file and one entry to `BUILTIN_PRECHECKS`, in the order commits, backmerge, migrations, env.

`.mishka.yml` in a service repo may set `hooks.env_schema`, a file path such as `.env.example`. The comparison's `mergeBase` is the commit the source and target branches share.

## Goals / Non-Goals

**Goals:**

- Name the exact keys, added and removed.

**Non-Goals:**

- See proposal.

## Decisions

### Reading a file, in `github/adapters/contents.ts`

`getFileText(client, { repo, path, ref }): Promise<string | null>` calls `GET /repos/{owner}/{repo}/contents/{path}?ref=`. It returns `null` on 404, decodes base64 content as UTF-8, and throws a `GitHubApiError` if the path is a directory or the file is over 1 MB (GitHub then omits `content`).

### The check, in `prechecks/builtin/env-keys.ts`

Check `env`, `runsWhenUnchanged: false`.

- No `hooks.env_schema`: status `manual`, label "Check for new env keys", summary "No env schema file is configured in .mishka.yml", fact `"unconfigured"`.
- The file isn't in `comparison.files` (by `path` or `previousPath`): status `pass`, label "Env keys", summary "No env key changes". No extra calls.
- Otherwise read it at `comparison.mergeBase` and at `sha`. A missing file has no keys. Keys come from lines matching `^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=`; blank lines and `#` comments are skipped. Diff the two key sets.
- No added or removed keys (only values or comments changed): status `pass`, summary "No env key changes".
- Otherwise: status `manual`, label "New env keys configured", summary "Added: `PAYMENTS_URL`. Removed: `LEGACY_FLAG`." with each part only when non-empty and keys sorted. `fact` is the sorted `+KEY`/`-KEY` list, so a further key unticks the box.

Values are never read into the summary, since example files sometimes hold real ones.

## Risks / Trade-offs

- [Two content calls per repo whose schema changed] → Only then.
