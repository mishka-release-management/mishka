# Design

## Context

The scaffold (#9) gives `packages/core` with tsup, vitest and strict TypeScript, and tests under `packages/*/test` that run against core's source. Unit tests must not touch the network and use recorded fixtures under `test/fixtures`. See proposal.md for why one factory.

## Goals / Non-Goals

**Goals:**

- One entry point, `createGitHubClient`, that every adapter receives instead of building its own client.
- An auth seam that App mode (#52) can fill with installation tokens without changing callers.
- Deterministic tests: no real timers, no network, no real `gh` process.

**Non-Goals:**

- Server-error retries, caching or ETag handling.
- Command wiring in the CLI. That arrives with the first command.

## Decisions

### Everything lives in `packages/core/src/github/`

The client is shared infrastructure for release logic, so it belongs in core. Planned files:

- `client.ts`: `createGitHubClient(options)` resolving to `{ rest, paginate, graphql, calls, reportCallBudget() }`.
- `auth.ts`: the `AuthStrategy` type and `selfManagedTokenAuth({ env, runGh })`, which resolves the token in the spec's order.
- `errors.ts`: `GitHubAuthError` and `GitHubApiError`, each carrying `exitCode: 2`, with the token stripped from messages.
- `../logger.ts`: a minimal `Logger` interface (`debug`, `info`, `warn`, `error`) and a no-op default. The CLI and App supply real loggers later.

### `@octokit/core` with plugins, not `@octokit/rest` or `octokit`

We compose `@octokit/core` with `plugin-rest-endpoint-methods`, `plugin-paginate-rest` and `plugin-throttling`, and take GraphQL from the same instance's `graphql` method so it shares auth, hooks and the throttle. This is the same thing `@octokit/rest` does, minus `plugin-request-log`, and it lets us pin the throttle plugin alongside it. The `octokit` meta-package is rejected because it bundles App and OAuth code that core doesn't need yet; #52 adds `@octokit/auth-app` on its own.

### Token resolution order

`GH_TOKEN`, then `GITHUB_TOKEN`, then `gh auth token`. The issue names `GH_TOKEN` and `gh`. `GITHUB_TOKEN` is added because it is the variable GitHub Actions sets, and it's the same order the `gh` CLI itself uses, so users get no surprises. `gh auth token` runs through `execFile` with a 5-second timeout and no shell. The runner is injected, so tests never start a real process.

`selfManagedTokenAuth` resolves lazily and caches the result, so building the strategy does nothing. `createGitHubClient` is async and asks the strategy for a token once before returning, because the "No token available" scenario requires creation itself to fail. A path that makes no GitHub calls should therefore not create a client. The client asks the strategy again before every request, so App mode (#52) can rotate installation tokens.

### Rate limits with `plugin-throttling`

- `onSecondaryRateLimit`: retry once, waiting `retry-after` seconds (the plugin passes it). On the second hit, fail.
- `onRateLimit` (primary): retry once if the reset is at most 60 seconds away; otherwise fail at once with the reset time in the error. Waiting up to an hour inside a CLI command is never what a user wants.

The 60-second limit and the single retry are constants in `client.ts`, not config. They can become options if a handler needs different values.

### Counting calls with a request hook

A `hook.before('request')` increments `calls.rest` or `calls.graphql`, based on whether the route is `POST /graphql`. Because the hook runs on every attempt, retries are counted, which is what a budget should measure. `reportCallBudget()` logs `github calls: rest=<n> graphql=<n>` at debug level. Commands call it in a `finally` block once the CLI exists.

### Testing without network or real time

Octokit accepts a custom `request.fetch`. Tests pass a fake fetch that replays recorded responses from `packages/core/test/fixtures/github/` (status, headers, body as JSON). Retry waits use vitest fake timers, so the "waits 2 seconds" scenario asserts on advanced time, not on wall time. All fixture tokens use fake values such as `ghs_REDACTED`.

## Risks / Trade-offs

- [`plugin-throttling` also queues requests through Bottleneck, which adds a dependency and some latency] → It's the official plugin and the queue avoids secondary limits in the first place. If it proves heavy, the two handlers can move to a plain request hook.
- [Counting retries makes the budget look higher than the logical number of operations] → The budget's purpose is to compare with GitHub's limits, which also count retries.
- [Adding `GITHUB_TOKEN` widens the issue's scope slightly] → It is one line, matches `gh`, and is called out for the maintainer's review.
