# Proposal

Issue: #21

## Why

Setting up a meta repo by hand means learning the whole config format first. `mishka init` writes a valid `mishka.yml` from a few answers, suggests the meta repo naming convention, and tags the repo so every meta repo in an organization can be found with one search. It is also the first CLI command, so it sets up the CLI skeleton the later commands reuse.

## What Changes

- Add the `mishka` CLI entry point (commander) with the exit-code rules from the MVP spec: 0 success, 1 validation or gate failure, 2 GitHub API or auth error.
- Add `mishka init`, which asks for the repos that ship together and writes a version 1 `mishka.yml` with those repos and `uat` and `prod` environments. Every prompt has a matching flag, so it also runs non-interactively.
- Refuse to overwrite an existing `mishka.yml` unless `--force` is given.
- `--create-repo` creates the meta repo in an organization, suggesting `<product>-releases`, or `mishka-releases` when the organization has a single release train.
- Add the `mishka-releases` topic to the meta repo, whether it was just created or `init` ran inside an existing GitHub repo.

## Capabilities

### New Capabilities

- `cli`: the `mishka` command-line interface: its commands, flags, output and exit codes.

### Modified Capabilities

None.

## Out of scope

- `.mishka.yml` stubs for service repos. The issue asks only for `mishka.yml`; stubs can follow as their own issue.
- Gates beyond a placeholder sign-off on each environment, deploy order beyond listing the repos in order, and testing labels. Users edit the file for those.
- Pushing the new file to the meta repo. `init` writes locally; the user commits it.
- `mishka validate` itself (#22). The scaffold is checked here with the same parser `validate` uses.

## Impact

- `packages/cli`: new `bin` entry `mishka`, `src/main.ts`, `src/commands/init.ts`, an output helper and the error-to-exit-code handler. New dependencies `commander` and `@clack/prompts`.
- `packages/core`: `config/scaffold.ts` (renders the YAML from answers), `config/naming.ts` (the name suggestion), and a repos adapter for creating a repo and adding a topic, on the #16 client.
- Blocked by #14 for the schema, and by #16 for `--create-repo` and topics.
