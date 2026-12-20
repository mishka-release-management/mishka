# Spec Delta

## ADDED Requirements

### Requirement: Private e2e package

The end-to-end suites SHALL live in a private workspace package, `@mishka-release/e2e`, that tests the CLI and the App from the same commit and is never published.

#### Scenario: Runs from the workspace
- **GIVEN** a checkout of the repository with the e2e secrets set
- **WHEN** `pnpm --filter @mishka-release/e2e test` runs
- **THEN** every suite runs against the CLI and the App built from that checkout

#### Scenario: Not part of the unit tests
- **GIVEN** a checkout with no e2e secrets
- **WHEN** `pnpm test` runs at the root
- **THEN** no e2e scenario runs and nothing touches the network

#### Scenario: Never published
- **GIVEN** a changeset release runs
- **WHEN** it versions and publishes packages
- **THEN** `@mishka-release/e2e` is neither versioned nor published

### Requirement: Scenarios from the test plan

The suites SHALL run the test plan's cases as Gherkin scenarios, one feature file per suite and one scenario per case, each named with its case ID.

#### Scenario: Case ID in the test name
- **GIVEN** case A2 "Open a release" in the test plan
- **WHEN** the suites run
- **THEN** the results list a test whose name contains "A2 Open a release"

#### Scenario: Suite selection
- **GIVEN** the maintainer wants only suite C
- **WHEN** they run the e2e command with that suite's feature file or its tag
- **THEN** only suite C's scenarios run, after suite C's setup

#### Scenario: Missing step
- **GIVEN** a scenario uses a step with no definition
- **WHEN** the suites run
- **THEN** that scenario fails and names the undefined step

### Requirement: Known starting state

Each suite SHALL start from a reset sandbox with the test-bed preconditions in place.

#### Scenario: Reset before a suite
- **GIVEN** an earlier run left a release open and `rel/*` tags behind
- **WHEN** a suite starts
- **THEN** the sandbox is reset first, so no release is open and no `rel/*` tag exists

#### Scenario: Bot login set
- **GIVEN** the reset left `mishka.yml` without `release.bot`
- **WHEN** suite setup runs
- **THEN** `release.bot` names the App's bot login, and running setup again makes no commit

#### Scenario: Protection rule on
- **GIVEN** the service repos' `uat` and `prod` environments have no Mishka rule
- **WHEN** suite setup runs
- **THEN** each of the six environments has the App's custom protection rule, and running setup again changes nothing

#### Scenario: Setup fails
- **GIVEN** the sandbox reset exits with an error
- **WHEN** a suite starts
- **THEN** the suite's scenarios are not run and the run reports the setup error

### Requirement: Sandbox guard

The harness SHALL refuse to write to any org other than the configured sandbox org.

#### Scenario: Wrong org
- **GIVEN** the target org is set to an org whose meta repo lacks the `mishka-sandbox` topic
- **WHEN** the suites start
- **THEN** they stop before any write and name the org

#### Scenario: No org set
- **GIVEN** the target org is not set
- **WHEN** the suites start
- **THEN** they stop before any network call and say which setting is missing

### Requirement: App in the test run

The suites SHALL start the App and a tunnel for each run, point the App's webhook at that tunnel, and SHALL not depend on any hosting provider.

#### Scenario: App reachable
- **GIVEN** the App container and the tunnel are started
- **WHEN** setup checks the webhook URL's health endpoint through the tunnel
- **THEN** it answers 200 before any scenario runs

#### Scenario: App never comes up
- **GIVEN** the health endpoint does not answer 200 within the start timeout
- **WHEN** setup waits for it
- **THEN** the run fails with the App's container logs attached

#### Scenario: Webhook points at the run
- **GIVEN** the App's webhook URL points anywhere else
- **WHEN** a run starts its tunnel
- **THEN** the webhook URL is the tunnel's address with `/webhooks` before any scenario runs, and starting again with the same address changes nothing

#### Scenario: Restart cases
- **GIVEN** a scenario needs the App down, as E5, E6 and E9 do
- **WHEN** it stops and starts the App
- **THEN** it stops and starts the App that the run started, never a hosted service

### Requirement: Local use

A developer SHALL be able to run the App against the sandbox for manual work, and rerun any case, from a laptop with the same settings CI uses.

#### Scenario: App up for manual work
- **GIVEN** `e2e/.env` holds the settings
- **WHEN** the developer runs the `up` command
- **THEN** the App and a tunnel start, the webhook points at the tunnel, the tunnel URL is printed, and both stay up until the developer stops them

#### Scenario: App restarted on a code change
- **GIVEN** the App was started with `up --watch`
- **WHEN** the developer saves a change to the App's or core's source
- **THEN** the App is rebuilt and restarted, and the tunnel URL and webhook stay the same

#### Scenario: One case against a running App
- **GIVEN** the App was started with `up`
- **WHEN** the developer runs one case by its ID with the attach setting
- **THEN** only that case runs, against the App already running, and the App is left running

#### Scenario: Missing setting
- **GIVEN** `e2e/.env` lacks the App's private key
- **WHEN** the developer runs `up` or `test`
- **THEN** it stops before any network call and names the missing setting

### Requirement: Assertions on GitHub

Scenarios SHALL decide pass or fail from what GitHub shows and from the CLI's exit code and output, never from a hosting provider's logs.

#### Scenario: App reaction
- **GIVEN** a step ticks the uat sign-off box as the test user
- **WHEN** the scenario waits for the App
- **THEN** it passes once exactly one gate.passed comment by the App's bot is on the release issue

#### Scenario: Deployment rejected
- **GIVEN** a deploy is started for an environment Mishka should hold
- **WHEN** the scenario checks the outcome
- **THEN** it reads the run's approvals from the GitHub API and matches the state and the comment text

### Requirement: Waits with timeouts

Every wait for an asynchronous effect SHALL poll GitHub until a condition holds or a timeout passes, and SHALL report what it last saw.

#### Scenario: Effect arrives
- **GIVEN** the App posts a comment 8 seconds after a tick
- **WHEN** the step polls with a 60-second timeout
- **THEN** the step passes as soon as the comment is seen

#### Scenario: Effect never arrives
- **GIVEN** the App posts nothing
- **WHEN** the timeout passes
- **THEN** the step fails with the condition, the timeout and the last state it read

#### Scenario: Nothing should happen
- **GIVEN** a step expects no new comment, as B10 does
- **WHEN** it waits
- **THEN** it watches for the quiet period and fails at the first unexpected comment

### Requirement: Optional and known-failing cases

Scenarios that need a second GitHub account, or that fail for a known issue, SHALL be marked so that the run stays meaningful.

#### Scenario: No second account
- **GIVEN** no token is set for the second account
- **WHEN** the suites run
- **THEN** scenarios tagged `@second-account` are reported as skipped, not failed

#### Scenario: Known issue still open
- **GIVEN** a scenario is tagged with a known issue and still fails
- **WHEN** the suites run
- **THEN** it counts as an expected failure and the run stays green

#### Scenario: Known issue fixed
- **GIVEN** a scenario tagged with a known issue now passes
- **WHEN** the suites run
- **THEN** the run fails and names the scenario, so its tag is removed

### Requirement: CI workflow

A workflow SHALL run the suites with its secrets kept in a protected `e2e` environment.

#### Scenario: Push to develop
- **GIVEN** a commit lands on `develop`
- **WHEN** the e2e workflow runs
- **THEN** it builds the App image from that commit and runs every suite against it

#### Scenario: Pull request from a fork
- **GIVEN** a pull request
- **WHEN** CI runs for it
- **THEN** the e2e workflow does not run and no e2e secret is exposed

#### Scenario: One run at a time
- **GIVEN** an e2e run is in progress
- **WHEN** another one is started
- **THEN** the second waits for the first to finish, because both use the same sandbox org

#### Scenario: Results kept
- **GIVEN** an e2e run finishes, passing or failing
- **WHEN** the maintainer opens the run
- **THEN** it has a JUnit report with one entry per case ID and the App's container logs as artifacts
