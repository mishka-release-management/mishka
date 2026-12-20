# Proposal

Issue: #174

## Why

The mishka-demo test plan has 72 Gherkin cases in six suites, and today they are run by hand against the App on Fly. Most of them are deterministic: run a CLI command or tick a box, then wait for the App to react on GitHub. A harness runs them faster, the same way every time, and on every merge to `develop`, so a regression in the CLI or the App shows up before a release does. An agent stays useful for exploratory testing, outside this change.

## What Changes

- Add a private workspace package `e2e/`, named `@mishka-release/e2e` with `"private": true`. It depends on `@mishka-release/cli` and `@mishka-release/app` with `workspace:*`, so it always tests the code in the same commit. Changesets and npm skip it, and the root `pnpm test` does not run it.
- Run the test plan's scenarios as `.feature` files with Vitest and QuickPickle. One feature file per suite (A to F), one scenario per case, each scenario title starting with the case ID (`A2 Open a release`).
- Step definitions drive the real `mishka` CLI as a child process, act on GitHub through its REST API as the test user (ticking boxes, pushing commits, starting deploys), and assert only on what GitHub shows: comments, their authors, issue bodies, ticks, tags, deployment approvals and exit codes.
- Each suite starts from a known state: a sandbox reset with `mishka-demo/sandbox-setup` at a pinned commit, then the test-bed preconditions (S3 `release.bot`, S4 the protection rule on every `uat` and `prod` environment), done through the API.
- The App runs as a container in the test run, built from the repository's `Dockerfile`. GitHub reaches it through a Cloudflare tunnel whose hostname is the test App's webhook URL. Restart cases (E5, E6, E9) stop and start that container instead of a Fly machine.
- A guard refuses to run unless the target org is the configured sandbox org and its meta repo carries the sandbox topic.
- Cases that need a second GitHub account are tagged `@second-account` and are skipped when that account's token is missing. Cases blocked by a known issue are tagged `@known` with the issue ID and run as expected failures, so the run stays green and turns red when one starts passing.
- A workflow, `.github/workflows/e2e.yml`, runs the suites on pushes to `develop`, nightly, and on demand. Its secrets live in a protected `e2e` environment.
- `docs/contributing/e2e.md` explains how to run the suites locally and how to set up the tunnel, the test App and the secrets.

## Capabilities

### New Capabilities

- `e2e-harness`: the automated end-to-end suites, their setup, isolation and reporting.

### Modified Capabilities

None. The harness checks existing behavior and changes none of it.

## Out of scope

- Fixing the known issues K1 to K18. Their cases are tagged, not fixed.
- Testing published releases from the outside. The same suites can later point at the `next` npm tag and the published image.
- Load tests, browser tests, and exploratory agent runs.
- Any change to the product CLI, the App or core. Sandbox setup stays in `mishka-demo/sandbox-setup`.
- Hosting: nothing here depends on Fly. The Fly demo App is left alone.

## Impact

- New `e2e/` package (Vitest, QuickPickle, Octokit). `pnpm-workspace.yaml` gains `e2e`.
- New workflow `.github/workflows/e2e.yml` and the `e2e` environment with its secrets, set up by the maintainer.
- New doc `docs/contributing/e2e.md`.
- A test GitHub App and a sandbox org dedicated to the runs, created by the maintainer (see design, Decision 2).
