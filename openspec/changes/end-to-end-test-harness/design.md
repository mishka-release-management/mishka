# Design

## Context

The test plan ([Mishka test plan: mishka-demo test bed](https://claude.ai/artifact/Syj6YEtmaqPWdY8gSZgaKC)) lists 72 cases: Suite A (release lifecycle with the CLI, A1 to A20), B (the App reacting, B1 to B15), C (the protection rule, C1 to C10), D (prechecks, D1 to D9), E (idempotency, trust and recovery, E1 to E9) and F (doctor, validate, App setup and reset, F1 to F9). Each case has a Gherkin scenario, the steps a person runs, and what to check. The first manual run on Dec 20 passed A2, B1, B12 and C2, failed B14 (K14, `release.bot` unset) and was blocked on A18.

Several manual steps lean on Fly (`fly logs`, `fly machine stop`). The harness replaces each of them with something GitHub shows, or with control of a container it started itself.

None of the harness is release logic, so none of it goes in `packages/core`. The harness lives entirely in `e2e/`. It reuses core's exported audit-event and manifest parsers to read what Mishka wrote, rather than parsing comments a second way.

## Goals and non-goals

Goals: run every case that can be automated, unattended, in CI and from a laptop; make each failure easy to read; keep the sandbox safe from mistakes.

Non-goals: fixing known issues, testing published packages, load tests, browser tests.

## Decision 1: Vitest with QuickPickle

QuickPickle runs `.feature` files as Vitest tests. The Gherkin matches the test plan and the OpenSpec scenarios, and Vitest is already the repository's test runner, so there is no second runner, and TypeScript, watch mode and JUnit output come with it. Cucumber-js would add a separate runner and config. Playwright-bdd would bring a browser for tests that never open one.

QuickPickle's special tags carry the harness's markers:

| Tag | Effect | Used for |
|---|---|---|
| `@sequential` | scenarios in a feature run in order | every feature, since cases build on each other |
| `@skip` | skipped | cases whose steps the API cannot do (none planned; see the table below) |
| `@known` plus `@K<n>` | `test.fails`: passes while the case fails, fails once it passes | cases blocked by a known issue |
| `@second-account` | skipped by a `Before` hook when `E2E_SECOND_GH_TOKEN` is unset | B4, B5, B11, E3 |

If the Gherkin layer ever gets in the way, the same step functions work from plain `describe`/`it` tests named after each case, so nothing is lost by choosing it.

## Decision 2: a dedicated sandbox org and test App

The runs need an org that nothing else touches, because each suite resets it, and a GitHub App whose webhook URL is the tunnel. The org is a setting (`E2E_ORG`). Pending the maintainer's choice, the plan assumes a new org, `mishka-e2e`, built with `mishka-sandbox init`, and a test App registered there with `mishka app create --org mishka-e2e --webhook-url <tunnel URL>`.

Reusing `mishka-demo` was considered. It would need the Fly App suspended during runs, since two Apps installed on one org record every event twice, and a run would wipe whatever the maintainer was trying by hand.

The App's credentials (`E2E_APP_ID`, `E2E_APP_PRIVATE_KEY`, `E2E_WEBHOOK_SECRET`) are used twice: to start the App container, and by the harness to sign App JWTs for the cases that need the App's own API (E7 redelivery, the installation lookups for S4 and F3).

## Decision 3: the App in a container, reached through a Cloudflare tunnel

The run builds the image from the repository's `Dockerfile`, as the `container` CI job already does, and starts it with `--publish 127.0.0.1:3000:3000`. `cloudflared` runs next to it on the host network with the tunnel token (`E2E_TUNNEL_TOKEN`). The tunnel's published route maps the fixed hostname to `http://localhost:3000`, and that hostname's `/webhooks` path is the test App's webhook URL. Setup waits until `<hostname>/healthz` answers 200 through the tunnel, which proves both the App and the route.

A named tunnel was chosen over a quick tunnel: its hostname never changes, so the App's webhook URL is set once. Between runs the tunnel is down, and GitHub's deliveries to it fail, which is harmless because nothing is happening in the sandbox then.

`e2e/src/app.ts` owns the container: `start`, `stop`, `restart`, `logs`, `exitCode`. E5 and E6 stop the container, act, and start it again; E9 sends `docker restart` and reads the exit code from `docker inspect`. The App's in-memory delivery list is lost on restart, as on Fly, which is what E7's second half checks.

The harness never reads `fly logs` or any hosting provider. Where the plan says "watch the logs", the case instead checks GitHub over a quiet period (Decision 5). The container log is kept as a run artifact for debugging only.

## Decision 4: setup per suite

A `BeforeAll` hook runs once per feature file, before its first scenario, and:

1. **Guards.** Reads `E2E_ORG`, then checks that `<org>/demo-meta` exists and carries the `mishka-sandbox` topic. Anything else stops the run before any write.
2. **Resets.** Runs `mishka-sandbox init <org> --reset --yes --app <slug>` from `mishka-demo/sandbox-setup`, checked out in CI at a pinned commit (`SANDBOX_SETUP_REF`) and built once per run. Locally, `E2E_SANDBOX_SETUP_DIR` points at a checkout.
3. **S3.** Sets `release.bot` to `<slug>[bot]` and `release.owners` to the test user in `demo-meta`'s `mishka.yml`, through the contents API, only if it differs.
4. **S4.** For each service repo and each of `uat` and `prod`, adds the test App as a custom deployment protection rule through `POST /repos/{owner}/{repo}/environments/{env}/deployment_protection_rules`, only if it is missing.
5. **Clones** `demo-meta` into a temporary directory, which is the CLI's working directory for the suite, and deletes it afterwards. The temporary clone is test scaffolding, not product state.

Re-running steps 3 and 4 writes nothing, so a failed suite can be re-run on its own.

## Decision 5: steps and waits

The step library is split by what it acts on, so each step file is short:

| Module | What it does |
|---|---|
| `src/cli.ts` | Runs the built `mishka` binary (`packages/cli/dist`) as a child process with `GH_TOKEN`, captures exit code, stdout and stderr |
| `src/github.ts` | Octokit with the throttling plugin, one client for the test user, one for the second account, one for the App |
| `src/release.ts` | Finds the release issue, reads its events and manifest with core's parsers, ticks and unticks boxes by editing the body as the test user, counts comments |
| `src/deploy.ts` | Starts `deploy.yml` with `workflow_dispatch`, finds the run it created, waits for it, reads its approvals |
| `src/repo.ts` | Pushes commits, opens and merges pull requests, creates branches, edits files |
| `src/wait.ts` | `waitFor(condition, {timeout, interval})` and `staysTrue(condition, {period})` |
| `src/app.ts` | The App container (Decision 3) |
| `src/sandbox.ts` | Guard, reset and preconditions (Decision 4) |

`waitFor` polls every 2 seconds up to 60 seconds by default (`E2E_WAIT_SECONDS`), and on timeout fails with the condition's description and the last value it read. `staysTrue` watches for a quiet period, 20 seconds by default, and fails at the first change: B2, B10 and B13 use it for "nothing is posted". Deploy runs get their own, longer timeout (5 minutes), since they wait for a runner.

Step text follows the test plan's Gherkin. Where a plan scenario says "When they tick the uat sign-off box", the step edits the issue as that user. Where it says "And `mishka refresh` runs, or the App reacts", the step waits for the App and does not run the CLI, so the App's reaction is what is tested.

## Decision 6: order inside a suite

The plan's cases depend on each other ("run this before A7"). Each feature lists its scenarios in an order that works top to bottom, and each scenario's `Given` steps establish their own preconditions where that is cheap, for example "Given release 0.1.0 is open in uat" opens it only if it is not open. Suite A runs in this order: A1, A2, A3, A4, A5, A6, A11, A12, A13, A16, A7, A8, A9, A10, A15, A17, A18, A19, A14 (on 0.2.0), A20 (cancels 0.2.0). Suites B to F follow the same rule. A case that depends on another case's side effect says so in its `Given`, so a failure there shows as a failed precondition, not a confusing assertion.

## Case coverage

Every case is automated except where noted. The plan's "Not built" list (slash commands, issue forms, App hooks, App tagging, the doctor warning for `release.bot`, `deploy_order` enforcement) has no scenarios.

| Case | How the manual step is automated | Notes |
|---|---|---|
| A1 to A20 | CLI child process; ticks by issue edit; deploys by `workflow_dispatch` | A14 and A20 use release 0.2.0 |
| B1 to B15 | Issue edits and pushes as the test user; App reaction read from comments by the bot | B4, B5, B11 tagged `@second-account`; B2, B10, B13 use `staysTrue` instead of the Fly log |
| C1 to C10 | Approvals API on the run | C10 edits `mishka.yml` and restores it |
| D1 to D9 | Prechecks sub-issue and `precheck.result` events | D2 and D9 run after a close |
| E1, E2, E4 | CLI twice, comment counts | E2's second half removes `release.bot` and expects duplicates |
| E3 | Second account posts the forged comment | `@second-account` |
| E5, E6, E9 | Stop, start and restart the App container | replaces `fly machine stop/start/restart` |
| E7 | `POST /app/hook/deliveries/{id}/attempts` with the App JWT | replaces "Redeliver" in the UI |
| E8 | Unsigned POST to the tunnel URL | expects 401 |
| F1, F2, F4, F5 | CLI; F2 writes the App's `.env` into the temporary clone and deletes it | |
| F3 | Removes demo-worker from the installation through the API, then puts it back | becomes `@skip` with a note if the API refuses a classic token |
| F6 | `mishka app create` in a temporary directory holding a fake `.env` | must exit 1 before any network call or browser |
| F7 | `docker run` of the built image without `MISHKA_WEBHOOK_SECRET` | |
| F8, F9 | `mishka-sandbox init` without and with `--reset` | |

Known-issue tags are set during the build from what actually fails, each with its `@K<n>` and a comment linking the issue. K14 is not tagged: setup step 3 sets `release.bot`, which is the fix the plan names.

## Decision 7: CI

`.github/workflows/e2e.yml`:

- Triggers: `push` to `develop`, a nightly `schedule`, and `workflow_dispatch` with an optional `suite` input (a tag such as `@suite-c`). Never `pull_request`, so forks never see the secrets.
- `environment: e2e`, which holds the secrets and requires the maintainer's approval.
- `concurrency: { group: e2e, cancel-in-progress: false }`, because every run shares one org.
- Steps: checkout, pnpm, Node 24, install, `pnpm build`, check out and build `sandbox-setup` at `SANDBOX_SETUP_REF`, `docker build`, start the App and `cloudflared` (image pinned by digest), wait for health, `pnpm --filter @mishka-release/e2e test --reporter=default --reporter=junit`, then always upload the JUnit report and `docker logs`, and stop both containers.
- Every action is pinned to a full commit SHA with a version comment (rule 8). `timeout-minutes: 120`.

Settings, stored in the `e2e` environment:

| Name | Kind | What it is |
|---|---|---|
| `E2E_ORG` | variable | the sandbox org |
| `E2E_WEBHOOK_URL` | variable | `https://<tunnel hostname>/webhooks` |
| `E2E_APP_SLUG` | variable | the test App's slug; the bot login is `<slug>[bot]` |
| `SANDBOX_SETUP_REF` | variable | pinned commit of `mishka-demo/sandbox-setup` |
| `E2E_TUNNEL_TOKEN` | secret | the Cloudflare tunnel token |
| `E2E_GH_TOKEN` | secret | classic token of the test user, an owner of the org, with `repo`, `workflow`, `admin:org` and `project` |
| `E2E_SECOND_GH_TOKEN` | secret, optional | a second org member with write access to `demo-meta` |
| `E2E_APP_ID`, `E2E_APP_PRIVATE_KEY`, `E2E_WEBHOOK_SECRET` | secrets | the test App's credentials, from `mishka app create` |

Locally, the same names are read from `e2e/.env`, which is git-ignored, and `docs/contributing/e2e.md` explains how to start `cloudflared` on a laptop.

## Package wiring

- `pnpm-workspace.yaml` adds `e2e`. `e2e/package.json` is `@mishka-release/e2e`, `"private": true`, with `@mishka-release/cli`, `@mishka-release/app` and `@mishka-release/core` as `workspace:*`, and `vitest`, `quickpickle`, `@octokit/*` and `dotenv` as dev dependencies.
- `.changeset/config.json` gains `"privatePackages": { "version": false, "tag": false }`, so the package is never versioned. The other packages are public, so this changes nothing for them.
- `e2e/vitest.config.ts` includes only `e2e/features/**/*.feature`, sets `fileParallelism: false`, and has its own timeouts. The root `vitest.config.ts` already includes only `packages/*/test` and `test`, so `pnpm test` never runs e2e.
- The root `tsconfig.json` and ESLint config include `e2e/src` and `e2e/steps`, so `pnpm typecheck` and `pnpm lint` cover the harness.

## Risks and trade-offs

- **Run time.** One reset per suite, `mishka open` taking about 45 seconds (K8), and real deploy runs put a full run at an estimated 45 to 75 minutes. Hence nightly and on `develop`, not on every pull request.
- **GitHub rate limits and flakiness.** Polling stays well inside the 5,000 requests an hour for one token. The throttling plugin backs off on secondary limits, and a scenario that times out reports the last state it saw.
- **The sandbox tool can change.** Pinning `SANDBOX_SETUP_REF` keeps runs repeatable; bumping it is a one-line change.
- **A broad token in CI.** A classic token reaches every org its user belongs to, not only the sandbox. A dedicated test user that is a member of the sandbox org alone keeps a leaked token harmless elsewhere. Using the maintainer's own token works too, with the required reviewers on the `e2e` environment as the safeguard.
