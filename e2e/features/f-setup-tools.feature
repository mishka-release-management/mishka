@suite-f
Feature: Suite F, doctor, validate, App setup and reset
  The setup tools themselves: the CLI's checks, App registration, the service's start-up check
  and the sandbox tool.

  Scenario: F1 Healthy setup
    When I run "mishka doctor"
    Then it exits with code 0

  Scenario: F2 App installed everywhere
    Given the App's credentials are in a .env file in the meta repo checkout
    When I run "mishka doctor --app"
    Then it exits with code 0

  Scenario: F3 App missing from a repo
    Given the App's credentials are in a .env file in the meta repo checkout
    And worker is left out of the App's installation
    When I run "mishka doctor --app"
    Then it exits with code 1
    And the output mentions "demo-worker"

  Scenario: F4 JSON output keeps the report and the exit code
    Given the App's credentials are in a .env file in the meta repo checkout
    And worker is left out of the App's installation
    When I run "mishka doctor --app --json"
    Then it exits with code 1
    And it prints JSON

  Scenario: F5 Several problems reported together
    Given my local mishka.yml lists "payments" in deploy_order and gives web the source branch "dev"
    When I run "mishka validate"
    Then it exits with code 1
    And the output mentions "payments"
    And the output mentions "dev"

  Scenario: F6 Existing credentials are kept
    Given a folder that already holds an App's .env
    When I run "mishka app create --org $ORG --webhook-url https://example.invalid/webhooks" in that folder
    Then it exits with code 1
    And the output mentions "--force"
    And the .env in that folder is unchanged

  Scenario: F7 Missing secret
    When the App starts without MISHKA_WEBHOOK_SECRET
    Then it exits with a non-zero code
    And its output names MISHKA_WEBHOOK_SECRET

  Scenario: F8 Nothing to do
    When I run the sandbox tool's init without --reset
    Then the sandbox tool exits with code 0
    And the sandbox tool says the sandbox is up to date

  Scenario: F9 Reset after a release
    Given no release is open
    And I have run "mishka open 0.1.0"
    When I reset the sandbox
    Then no rel/* tag is left in any service
    And no issue is open in the meta repo
    And the App is still installed on every sandbox repo
    When the test-bed preconditions are applied
    And I run "mishka open 0.1.0"
    Then it exits with code 0
    And the api prechecks say "5 commits ahead"
    And the api prechecks have a "Migrations reviewed" box naming "db/migrations/0003_orders_index.sql"
    And the web prechecks have a "New env keys configured" box naming "FEATURE_CHECKOUT_V2"
    And the worker prechecks have a "Backmerge required" box
