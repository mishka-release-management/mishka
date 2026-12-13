# Tasks

## 1. Setup

- [x] 1.1 Add `@octokit/core`, `@octokit/plugin-rest-endpoint-methods`, `@octokit/plugin-paginate-rest`, `@octokit/plugin-throttling` and `@octokit/graphql` to `packages/core` and verify `pnpm install` and `pnpm build` succeed
- [x] 1.2 Add the fake-fetch test helper in `packages/core/test/helpers/fake-fetch.ts`, which replays JSON fixtures from `packages/core/test/fixtures/github/` and records each request; verify with a smoke test that replays one fixture

## 2. Auth

- [x] 2.1 Add the `Logger` interface and no-op logger in `packages/core/src/logger.ts`; verify `pnpm typecheck` passes
- [x] 2.2 Write `AuthStrategy` and `selfManagedTokenAuth` in `packages/core/src/github/auth.ts`, with an injected `gh` runner and lazy, cached resolution; verify with the tests in 2.4
- [x] 2.3 Write `GitHubAuthError` and `GitHubApiError` in `errors.ts`, both with `exitCode: 2` and token redaction; verify with the tests in 2.4 and 3.4
- [x] 2.4 Add tests in `packages/core/test/github/auth.test.ts` whose names contain "Token from environment", "Token from GITHUB_TOKEN", "Token from gh CLI" and "No token available"; verify `pnpm test` passes

## 3. Client, rate limits and budget

- [x] 3.1 Write `createGitHubClient` in `packages/core/src/github/client.ts`, composing the plugins and exposing `rest` and `graphql` from one instance; verify with the test "REST and GraphQL share one client"
- [x] 3.2 Add the throttle handlers (secondary: retry once on `retry-after`; primary: retry once only when reset is within 60 seconds); verify with tests named "Secondary rate limit", "Secondary rate limit twice" and "Primary rate limit far from reset", using fake timers and recorded 403 fixtures
- [x] 3.3 Add the request hook that counts REST and GraphQL calls and `reportCallBudget()`; verify with the test "Call budget logging", which asserts the debug line and that a retried request counts twice
- [x] 3.4 Add the test "Token kept out of logs", which captures logger output and error messages for a failing request and asserts the token never appears; verify it passes
- [x] 3.5 Export `createGitHubClient`, `selfManagedTokenAuth`, the error classes and `Logger` from `@mishka/core`; verify `pnpm build` and that `packages/cli` can import them

## 4. Wrap-up

- [x] 4.1 Add a changeset for `@mishka/core` if changesets (#11) has landed; otherwise note in the pull request that it is pending
- [x] 4.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate add-github-client-factory`, and verify all pass

## Workflow follow-up

- After the maintainer merges, run `/openspec-archive-change add-github-client-factory` so `openspec/specs/github-adapters/spec.md` is created.
