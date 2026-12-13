# Design

## Context

#15 gives `loadConfig(reader)` with collected errors and warnings; #14's schema already rejects unknown `deploy_order` names; #16 gives the client; #21 gives `runCommand`, the output helper and exit codes. In the issue's scenarios, "the demo org config" just means a valid config. The tests use recorded fixtures, not the demo org.

## Goals / Non-Goals

**Goals:**

- Every problem in one run, each naming the file, repo or branch involved.
- Checks that live in core, so the App can run the same ones later.

**Non-Goals:**

- Permissions (#23).

## Decisions

### Checks live in core, printing lives in the CLI

`packages/core/src/config/validate.ts` exports `validateSetup(connect, reader)`, which returns `{ ok: boolean; warnings: ConfigWarning[]; results: { repo: string; ok: boolean; problems: string[] }[]; configErrors: ConfigError[] }`. `reader` supplies `mishka.yml`, which the CLI reads from the current directory; repo files always come from GitHub. `connect` builds the client only once `mishka.yml` is usable, so its problems are reported without a token. `packages/cli/src/commands/validate.ts` prints the result as lines or as `--json`, and picks the exit code.

### Order of checks

1. Read and parse `mishka.yml`. A missing file, or a schema or cross-reference error such as an unknown `deploy_order` name, stops here: there is no trustworthy repo list to check. Exit 1 with each `ConfigError`.
2. For each repo, in parallel: `GET /repos/{owner}/{repo}`. A 404 is reported as "repository acme/api not found or not accessible". GitHub returns 404 for both cases, so we say both.
3. For each reachable repo: `GET /repos/{owner}/{repo}/branches/{branch}` for source and target. A 404 names the repo and the branch.
4. Load the repo files with `loadConfig`, skipping repos whose source branch cannot be read, so each such problem is reported once. The loader's `ConfigLoadError` entries become problems of the repo they came from.

### Exit codes

Any config, repo or branch problem gives exit 1. Errors other than 404, such as a 401 or a 5xx, are thrown as `GitHubApiError` and exit 2, because they say nothing about the config.

### The issue's #17 dependency isn't needed

Branch existence is one `GET` per branch; it doesn't need compare. The dependency is dropped in the plan without changing any scenario.

## Risks / Trade-offs

- [Two to three calls per repo] → Small for the MVP's repo counts; the #16 budget logs them.
- [404 can't distinguish "missing" from "no access"] → The message says both, and `mishka doctor` (#23) explains access.
