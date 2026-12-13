# Proposal

Issue: #15

## Why

A release needs one merged view of its config: the central `mishka.yml` decides membership, order, environments and gates, and each service repo's `.mishka.yml` adds facts only that team knows, such as migration paths. Every command from `validate` onward needs that merged view, built the same way, with clear rules for who wins on a conflict.

## What Changes

- Add a config loader in core that reads `mishka.yml` from the meta repo and `.mishka.yml` from each listed repo's source branch, parses both with the v1 schemas (#14), and merges them into one resolved config.
- The central file wins on any key both files set, and the loader returns a warning that names each overridden key, the repo and the file.
- Unknown keys in either file fail loading with the key and the file path.
- A repo without `.mishka.yml` loads fine and has no optional hooks or prechecks.
- File reading goes through a small reader interface, with a local-disk reader and a GitHub reader, so the CLI can validate local files and the App can read from GitHub.

## Capabilities

### New Capabilities

None. The `config` capability is introduced by `add-config-schema-v1` (#14).

### Modified Capabilities

- `config`: adds the loading and precedence requirements. This delta uses ADDED requirements on top of #14's, which must be archived first.

## Out of scope

- The schemas themselves (#14).
- Checking that repos and branches exist or are reachable (#22, `mishka validate`) and permission checks (#23).
- Caching config between commands. Every command loads it fresh, since all state lives in GitHub.

## Impact

- New code in `packages/core/src/config/loader.ts` and `packages/core/src/config/readers/`.
- Depends on #14 (schemas) and on the GitHub client from #16 for the GitHub reader. If #16 has not merged when this is built, the GitHub reader task waits and the local reader ships first.
- No new dependencies.
