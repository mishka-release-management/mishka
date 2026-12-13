# Proposal

Issue: #16

## Why

Every adapter in M1 (#17 to #20) and every command after them talks to GitHub. If each one built its own Octokit, auth, rate-limit handling and call counting would be done differently in each place. One factory gives them a single client that authenticates the same way, survives rate limits the same way and counts every call, and it leaves room for App installation tokens (#52) without touching the adapters.

## What Changes

- Add a GitHub client factory in core that returns one object with a REST client and a GraphQL client sharing the same auth, retry and counting behavior.
- Resolve the token for self-managed mode from `GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. Fail with a clear auth error when none is found.
- Wait and retry once when GitHub answers with a secondary rate limit, honoring `retry-after`. Do the same for a primary rate limit that resets within 60 seconds; fail with the reset time otherwise.
- Count REST and GraphQL calls per client and log the totals at debug level when a command finishes.
- Never log or print the token.

## Capabilities

### New Capabilities

- `github-adapters`: how Mishka reaches GitHub: client creation, authentication, rate-limit handling and the call budget. The adapter issues (#17 to #20) add their requirements to this capability.

### Modified Capabilities

None.

## Out of scope

- App installation tokens and App-mode auth (#52). The factory takes an auth strategy so that change can add one without changing callers.
- Any adapter call such as compare, PR listing or issues (#17 to #20).
- Retrying server errors (5xx) or network failures. Only rate limits are retried here.
- The CLI wiring that calls the budget report after each command; that lands with the first commands (#21, #22). This change provides the report function and tests it.
- `mishka doctor` permission checks (#23).

## Impact

- New code in `packages/core/src/github/`; nothing in `packages/cli` or `packages/app` yet.
- New dependencies in `packages/core`: `@octokit/core`, `@octokit/plugin-rest-endpoint-methods`, `@octokit/plugin-paginate-rest`, `@octokit/plugin-throttling` and `@octokit/graphql`.
- A small `Logger` interface in core, which the CLI and App will implement.
- Errors from this layer map to exit code 2 (GitHub API or auth error), as the MVP spec's CLI section requires.
