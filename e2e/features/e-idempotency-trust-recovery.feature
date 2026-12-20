@suite-e
Feature: Suite E, idempotency, trust and recovery
  Run twice, write once. Mishka believes only events from trusted authors, and the App catches
  up on what it missed while it was down. The App is the one this run started, so the restart
  cases stop and start it directly.

  Scenario: E0 Open the release for this suite
    Given no release is open
    When I run "mishka open 0.1.0"
    Then it exits with code 0

  Scenario: E8 Unsigned payload
    Given release 0.1.0 is open
    When a request with no signature is posted to the App's webhook URL
    Then it is answered with status 401
    And nothing is posted

  @owns-app
  Scenario: E5 Reconcile records a missed tick
    Given release 0.1.0 is open in uat
    And the uat sign-off is not ticked
    And the App is stopped
    When I tick the uat sign-off box
    And the web deploy to uat starts
    And a commit is pushed to api develop
    And the App starts again
    Then the bot posts exactly one manifest.revised event naming only api
    And the bot posts exactly one gate.passed event for uat
    And the bot posts exactly one deploy.run event for web to uat with conclusion "success"

  @owns-app
  Scenario: E6 Request missed during a restart
    Given release 0.1.0 is open in uat
    And the App is stopped
    When the api deploy to uat starts
    And the deploy run is waiting
    And the App starts again
    Then Mishka answers the deploy within a minute

  Scenario: E7 Duplicate delivery
    Given the App has handled an issues delivery
    When GitHub redelivers it
    Then the redelivery is answered with a 2xx status
    And nothing is posted

  Scenario: E2 CLI reads bot events
    Given release.bot is set in mishka.yml
    And release 0.1.0 is open in uat
    And the bot has recorded a deploy.run event for api to uat
    When I run "mishka refresh"
    And I run "mishka sync"
    Then nothing is posted

  Scenario: E2 Duplicates come back without release.bot
    Given the bot has recorded a deploy.run event for api to uat
    And release.bot is removed from mishka.yml
    When I run "mishka sync"
    Then a second deploy.run event for api to uat is posted by me

  Scenario: E4 Edited event ignored
    Given release 0.1.0 is open
    And I have edited the text of one of my precheck.result comments
    When I run "mishka log --type precheck.result --json"
    Then it exits with code 0
    And the log leaves out the edited event
    And the output warns about the edited comment

  @second-account
  Scenario: E3 Forged event ignored
    Given release 0.1.0 is open in uat
    And I have run "mishka waive signoff --env uat --reason 'e2e waiver'"
    When the second account posts a copy of the gate.waived comment for prod
    And I run "mishka status --json"
    Then the status shows the prod gate "signoff" as "open"
    And the output warns about the forged comment

  @owns-app
  Scenario: E9 Graceful shutdown
    Given release 0.1.0 is open in uat
    And a commit is pushed to web develop
    And the bot has posted a manifest.revised event naming only web
    When I tick the uat sign-off box
    And the App restarts straight away
    Then the App exited with code 0
    And the bot posts exactly one gate.passed event for uat

  Scenario Outline: E1 Running <command> twice writes nothing the second time
    Given release 0.1.0 is open
    And I have run "<command>"
    When I run "<command>"
    Then it exits with code 0
    And nothing is posted
    And the release issue body is unchanged

    Examples:
      | command        |
      | mishka refresh |
      | mishka sync    |

  Scenario: E1 Promoting into the current environment writes nothing
    Given every uat gate has passed
    And I have run "mishka promote prod"
    When I run "mishka promote prod"
    Then nothing is posted

  Scenario: E1 Closing twice writes nothing the second time
    Given release 0.1.0 is open in prod
    When I tick the prod sign-off box
    Then exactly one gate.passed event for prod is recorded
    When the api deploy to prod runs
    And the web deploy to prod runs
    And the worker deploy to prod runs
    And I run "mishka sync"
    And I run "mishka close"
    Then it exits with code 0
    When I run "mishka close --version 0.1.0"
    Then nothing is posted
