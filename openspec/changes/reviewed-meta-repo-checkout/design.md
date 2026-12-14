# Design

## Context

- The CLI finds the meta repo from `origin` (`requireMetaRepo`) and reads the config with the local reader.
- Hooks run with `cwd` set to the checkout (#125).
- Writing commands already call `requireOwner`.

## Goals / Non-Goals

**Goals:**

- Commands only ever run from the owner-reviewed default branch.

**Non-Goals:**

- See proposal.

## Decisions

### `requireReviewedConfig`

It runs after `requireOwner`, before any write. In order:

1. `HEAD` is on the default branch, from `GET /repos/{meta}` → `default_branch`.
2. `HEAD`'s sha equals GitHub's branch head (`GET /repos/{meta}/branches/{branch}`).
3. The tracked files match that commit, as listed by `GET /repos/{meta}/git/trees/{sha}?recursive=1`, and `mishka.yml` is a file in it. Untracked files are not looked at.

Any failure throws `UsageError` (exit 1) with the matching message from the scenarios. For `--dry-run`, `status` and `log`, the same check prints a warning instead.

### Comparing the files

Git's object IDs are compared, so that line ending conversion (CRLF) and LFS do not read as edits:

- `git ls-files -s -z` has the same paths, modes and IDs as GitHub's tree.
- `git ls-files -v` flags no file assume-unchanged or skip-worktree.
- `git diff --cached --quiet` and `git diff --quiet` pass.
- Each file on disk has the reviewed ID: its bytes as they are, or else as `git hash-object` converts them. `git diff` alone is not enough, as it trusts the file times cached in the index and the local copy of the reviewed object, and either can be made to hide an edit.

A checked out submodule is refused.

### The checkout is not trusted

- Git runs with `--no-replace-objects`, `--work-tree=.`, `core.fsmonitor=false`, `core.hooksPath=/dev/null` and `GIT_NO_LAZY_FETCH=1`, and `diff` with `--no-ext-diff`, `--no-textconv` and `--ignore-submodules=all`.
- Before anything reads the worktree, the check refuses settings in the checkout's own git config that run a program or bring in attributes (filters, LFS extensions, `core.attributesFile`, `attr.tree`, configured hooks, partial clone), attributes in `.git/info/attributes`, and a `.gitattributes` that is not in the tree.
- Filters in the user's own git config do run: LFS and CRLF support need them.

### Override

`--allow-unreviewed-config` turns the error into a warning. The events the command posts gain the prose line "Ran with unreviewed config at <sha>". The schema doesn't change; this is free text.

## Risks / Trade-offs

- [Owners testing config changes locally] → `--dry-run` and the override cover it.
- [A checkout with filters in its own config, such as `git lfs install --local`, is refused] → install the filter in the user's git config.
