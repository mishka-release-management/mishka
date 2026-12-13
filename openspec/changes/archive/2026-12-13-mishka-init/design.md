# Design

## Context

#14 provides `parseCentralConfig` and the v1 types. #16 provides the GitHub client and its auth errors (exit code 2). `packages/cli` is an empty stub from #9. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- A CLI skeleton that #22, #23 and later commands reuse: one program, one error handler, one output helper.
- `init` that works the same with prompts or flags, so tests and scripts can drive it.

**Non-Goals:**

- Colors, spinners and other polish beyond what `@clack/prompts` gives by default.

## Decisions

### What lives where

- **core** `config/scaffold.ts`: `renderCentralConfig(answers)` turns `{ repos: {name, repo, source, target}[], environments }` into YAML text, with a `# yaml-language-server: $schema=` header pointing at the published JSON Schema. Its output must parse with `parseCentralConfig`; that is the "passes validate" check.
- **core** `config/naming.ts`: `suggestMetaRepoName({ product, singleTrain })` returns `mishka-releases` when `singleTrain` is true, otherwise `<product>-releases`.
- **core** `github/adapters/repos.ts`: `createRepo(client, { org, name, private })` and `addTopic(client, { repo, topic })`. `addTopic` reads the current topics and writes the union, so existing topics survive and a repeat run writes nothing.
- **cli** `src/main.ts`: the commander program, the `bin` entry, and `runCommand(fn)`, which catches errors, prints them, and exits with the error's `exitCode` (1 for `ConfigError` and other validation errors, 2 for `GitHubAuthError` and `GitHubApiError`, 1 by default). It also calls the client's `reportCallBudget()` in a `finally`, which wires up #16's budget log.
- **cli** `src/commands/init.ts`: prompts, flags, the overwrite check, file writing and calls into core.
- **cli** `src/output.ts`: `ok(line)`, `fail(line)`, `note(line)`, writing to stdout and stderr.

### Prompts with flag equivalents

`@clack/prompts` runs only when stdin is a TTY and a value wasn't given by flag. Flags: `--repo <name>=<owner/repo>` (repeatable), `--source <branch>` (default `develop`), `--target <branch>` (default `main`), `--force`, `--create-repo`, `--org <org>`, `--product <name>`, `--single-train`, `--name <repo>`. With no TTY and a required value missing, `init` exits 1 and names the missing flag.

`@clack/prompts` is small, typed and maintained; `inquirer` is heavier. The prompt layer sits behind an interface, so tests inject canned answers.

### "Single release train"

The CLI can't know this from GitHub. When `--create-repo` runs interactively, it asks "Does this organization have a single release train?" before suggesting a name. `--single-train` answers yes non-interactively, and `--product` answers no.

### Finding the repo to tag

Without `--create-repo`, `init` runs `git remote get-url origin` and parses a github.com owner and repo from it. If there's no remote, or it isn't GitHub, it skips the topic and prints the `gh repo edit --add-topic mishka-releases` command to run later. Without a remote, `init` needs no token at all. With a remote and no token, it prints the same command and exits 0: the file is written, and nothing failed. Any other GitHub error at this step exits 2.

### A repository that already exists

`--create-repo` reuses an existing repository without asking only when it has the `mishka-releases` topic, which marks a rerun. Otherwise it asks before using it (default no), and with no terminal it exits 1. Either refusal writes nothing.

### Writing the file

The overwrite check comes before any prompt, so a user isn't asked questions only to be refused. The file is written with the `wx` flag (fail if it exists) unless `--force`, which closes the race between check and write.

## Risks / Trade-offs

- [A placeholder sign-off approver must be edited by hand] → The scaffold uses the current GitHub login when a token is available, otherwise `@your-handle` with a comment. `validate` will catch an unedited placeholder once approver checks exist.
- [Creating a repo needs org permissions many users lack] → The 403 surfaces as a `GitHubApiError` naming the org and the permission, with exit code 2.
