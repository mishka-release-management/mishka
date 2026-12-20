# Tasks

## 1. Package

- [ ] 1.1 Add the `e2e/` workspace package `@mishka-release/e2e` (`"private": true`, `workspace:*` on cli, app and core), its `vitest.config.ts` with QuickPickle, and add it to `pnpm-workspace.yaml`, the root `tsconfig.json` and ESLint; verify with tests named "Runs from the workspace" (a smoke feature runs through `pnpm --filter @mishka-release/e2e test`) and "Not part of the unit tests" (root `pnpm test` collects no `.feature` file)
- [ ] 1.2 Set `privatePackages` in `.changeset/config.json`; verify with a test named "Never published" that runs `changeset status` with a changeset touching e2e and finds it not versioned

## 2. Harness core

- [ ] 2.1 Write `src/config.ts` and `src/sandbox.ts` guard; verify with unit tests named "Wrong org" and "No org set" against recorded fixtures (no network)
- [ ] 2.2 Write `src/wait.ts` (`waitFor`, `staysTrue`); verify with fake-timer unit tests named "Effect arrives", "Effect never arrives" and "Nothing should happen"
- [ ] 2.3 Write `src/github.ts`, `src/release.ts` (reusing core's event and manifest parsers), `src/repo.ts` and `src/deploy.ts`; verify the parsers and box-ticking against recorded issue fixtures
- [ ] 2.4 Write `src/cli.ts` (runs the built `mishka` binary, captures exit code and output)
- [ ] 2.5 Write `src/app.ts` (an `AppRunner` with container and process modes: start, stop, restart, logs, exit code) and `src/tunnel.ts` (quick tunnel, read its address, point the App's webhook at it, wait for `/healthz` through it); verify with tests named "App reachable" and "App never comes up", the second with an App that never listens, and "Webhook points at the run" against a recorded `/app/hook/config` fixture
- [ ] 2.6 Add the `up` (with `--watch`), `test` (with `E2E_APP=attach`) and `reset` scripts and `e2e/.env.example`; verify with tests named "App up for manual work", "App restarted on a code change", "One case against a running App" and "Missing setting"
- [ ] 2.7 Write the per-suite setup (reset, S3, S4, temporary clone); verify with e2e scenarios named "Reset before a suite", "Bot login set", "Protection rule on" and "Setup fails"
- [ ] 2.8 Add the tag handling: `@sequential` on every feature, `@known` mapped to expected failures, `@second-account` skipped without its token; verify with scenarios named "No second account", "Known issue still open" and "Known issue fixed", and "Missing step" for an undefined step

## 3. Features from the test plan

Each scenario's title starts with its case ID and the plan's scenario title, for example "A2 Open a release". Copy the Gherkin from the test plan, adjusting only step wording to the shared step library.

- [ ] 3.1 `features/a-release-lifecycle.feature`: A1 to A20 in the order from design Decision 6
- [ ] 3.2 `features/b-app-reactions.feature`: B1 to B15 (B4, B5, B11 `@second-account`); covers "App reaction"
- [ ] 3.3 `features/c-protection-rule.feature`: C1 to C10; covers "Deployment rejected"
- [ ] 3.4 `features/d-prechecks.feature`: D1 to D9
- [ ] 3.5 `features/e-idempotency-trust-recovery.feature`: E1 to E9 (E3 `@second-account`); covers "Restart cases"
- [ ] 3.6 `features/f-setup-tools.feature`: F1 to F9
- [ ] 3.7 Run every suite against the sandbox org; tag each case that fails for a known issue with `@known @K<n>`, and file an issue for any new failure; record the results in the test plan's results table

## 4. CI

- [ ] 4.1 Add `.github/workflows/e2e.yml` (push to develop, nightly, `workflow_dispatch` with a `suite` input; `environment: e2e`; one run at a time; actions pinned by SHA; JUnit and container logs uploaded); verify with scenarios named "Push to develop", "One run at a time" and "Results kept" by running it from `workflow_dispatch`, and with a test in `test/workflows.test.ts` named "Pull request from a fork" that checks the workflow has no `pull_request` trigger

## 5. Docs and wrap-up

- [ ] 5.1 Write `docs/contributing/e2e.md`: running locally, the local commands, installing `cloudflared`, sharing `mishka-demo` with manual testing, and every setting in design Decision 7; link it from `docs/contributing/workflow.md`
- [ ] 5.2 Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate end-to-end-test-harness --strict`; verify all pass. No changeset: no published package changes

## Maintainer setup (outside the code)

- Create the `e2e` environment with the settings in design Decision 7, copying the mishka-demo App's credentials from the current `.env`. No Cloudflare account or tunnel setup is needed.

## Workflow follow-up

- Archive after merge.
