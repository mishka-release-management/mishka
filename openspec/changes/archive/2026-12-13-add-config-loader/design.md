# Design

## Context

#14 defines `parseCentralConfig` and `parseRepoConfig`, which take YAML text and a file label and return typed config or a `ConfigError`. #16 defines the GitHub client. See proposal.md for why the loader exists.

## Goals / Non-Goals

**Goals:**

- One function, `loadConfig`, that returns the resolved config plus warnings, used by every command.
- The same merge rules whether the files come from disk or from GitHub.

**Non-Goals:**

- Reachability and permission checks (#22, #23).
- A generic deep-merge utility. The merge is explicit per key.

## Decisions

### All of it lives in core

`packages/core/src/config/loader.ts` holds `loadConfig(reader, options)`, which returns `{ config: ResolvedConfig, warnings: ConfigWarning[] }`. The CLI prints warnings; the App puts them in its log. Neither reimplements the merge.

### A reader interface instead of reading GitHub directly

```ts
interface ConfigReader {
  readCentral(): Promise<{ text: string; file: string }>;
  readRepoFile(repo: string, ref: string): Promise<{ text: string; file: string } | null>;
}
```

- `readers/local.ts` reads `mishka.yml` from a directory and, for tests and `validate --local`, repo files from a folder mapping.
- `readers/github.ts` uses the #16 client: `GET /repos/{owner}/{repo}/contents/.mishka.yml?ref={source}`, returning `null` on 404. The `file` label is `owner/repo@ref:.mishka.yml`, so errors name the exact file.

Alternative considered: making the loader take the client directly. Rejected because `validate` and the tests need disk reads, and a reader seam keeps the merge pure and easy to test.

### Explicit merge per key, central wins

`ResolvedRepo` is built from the central repo entry plus the repo file:

- `hooks` and `prechecks` come only from the repo file (the central schema has no such keys).
- `deploy` comes from the central file when set. If the repo file also sets it, the central value wins and a `ConfigWarning { repo, key: "deploy.workflow", file, message }` is returned for each differing leaf. If only the repo file sets it, the repo value is used with no warning.
- Any future key that both files can set must be added to this table explicitly, which keeps precedence reviewable.

### Repo files are read in parallel, errors are collected

Repo files are fetched with `Promise.all`, parsed, and every `ConfigError` is collected. If any exist, loading fails with one `ConfigLoadError` listing them all, so a user fixes every file in one pass. The central file is parsed first; if it fails, no repo files are read.

## Risks / Trade-offs

- [Reading from each repo's source branch means a config change on a feature branch has no effect until merged to source] → That's intended: config follows the code that ships.
- [Many repos mean many contents calls] → One call per repo, counted by the #16 budget. A GraphQL batch can replace it if budgets show it matters.
- [The `deploy` override relies on #14 accepting `deploy` in `.mishka.yml`] → That's in #14's plan; if it's removed in review, this delta's two deploy scenarios change to "unknown key" errors.
