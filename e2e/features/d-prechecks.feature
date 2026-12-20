@suite-d
Feature: Suite D, prechecks
  The sandbox seeds one finding in each service. Prechecks run when a release opens and again
  for each repo whose SHA moves.

  Scenario: D0 Open the release for this suite
    Given no release is open
    When I run "mishka open 0.1.0"
    Then it exits with code 0

  Scenario: D1 Repo with changes
    Given release 0.1.0 is open
    Then the api prechecks say "5 commits ahead"
    And the web prechecks say "4 commits ahead"
    And the worker prechecks say "4 commits ahead"
    And each service's prechecks link to the compare of main and its manifest SHA

  Scenario: D3 Migration added
    Given release 0.1.0 is open
    Then the api prechecks have a "Migrations reviewed" box naming "db/migrations/0003_orders_index.sql"

  Scenario: D4 Hook not configured
    Given release 0.1.0 is open
    Then the web prechecks say "No migrations path is configured in .mishka.yml"
    And the worker prechecks say "No migrations path is configured in .mishka.yml"

  Scenario: D5 Key added
    Given release 0.1.0 is open
    Then the web prechecks have a "New env keys configured" box naming "FEATURE_CHECKOUT_V2"

  Scenario: D7 Hotfix missing from source
    Given release 0.1.0 is open
    Then the worker prechecks have a "Backmerge required" box
    And exactly one backmerge.required event for worker is recorded, listing 2 commits

  Scenario: D6 Key removed
    Given release 0.1.0 is open
    When a key is deleted from web's .env.example on develop
    Then the bot posts exactly one manifest.revised event naming only web
    And the web prechecks name the removed key
    And the web prechecks have a "New env keys configured" box naming "FEATURE_CHECKOUT_V2"

  Scenario: D8 Backmerge done
    Given release 0.1.0 is open
    When main is merged into develop in worker through a pull request
    Then the bot posts exactly one manifest.revised event naming only worker
    And the worker prechecks have no "Backmerge required" box
    And the manifest holds worker's develop SHA

  Scenario: D9 Fix landed on main during the release
    Given release 0.1.0 is open in uat
    When I tick the uat sign-off box
    Then exactly one gate.passed event for uat is recorded
    When I run "mishka promote prod"
    And I tick the prod sign-off box
    Then exactly one gate.passed event for prod is recorded
    When a change is merged into api main through a pull request
    And the api deploy to prod runs
    And the web deploy to prod runs
    And the worker deploy to prod runs
    And I run "mishka sync"
    And I run "mishka close"
    Then it exits with code 0
    And the release records a backmerge item for api
    When I run "mishka close --version 0.1.0"
    Then nothing is posted

  Scenario: D2 Repo with no changes
    Given release 0.1.0 is closed
    When develop is merged into main in worker through a pull request
    And a commit is pushed to api develop
    And I run "mishka open 0.2.0"
    Then it exits with code 0
    And the status lists worker as "unchanged"
    And the Deploy sub-issue has no item for worker
