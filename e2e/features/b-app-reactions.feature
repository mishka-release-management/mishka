@suite-b
Feature: Suite B, the App reacting to events
  The App does the bookkeeping on its own: no CLI command runs in these cases except to set
  them up or to check the CLI agrees. Everything the App writes is posted by its bot.

  Scenario: B0 Open the release for this suite
    Given no release is open
    When I run "mishka open 0.1.0"
    Then it exits with code 0
    And release 0.1.0 is now open in uat

  @second-account
  Scenario: B4 Sign-off by a non-approver
    Given release 0.1.0 is open in uat
    And the uat sign-off is not ticked
    When the second account ticks the uat sign-off box
    Then the bot posts exactly one signoff.ignored event for uat
    And the status shows the uat gate "signoff" as "open"

  Scenario: B1 Last approval ticked
    Given release 0.1.0 is open in uat
    And the uat sign-off is not ticked
    When I tick the uat sign-off box
    Then the bot posts exactly one gate.passed event for uat

  Scenario: B2 Edit by the bot itself
    Given the bot has recorded a gate.passed event for uat
    When the App's own edits of the release issue are delivered back to it
    Then nothing is posted

  Scenario: B3 Gates already recorded
    Given the bot has recorded a gate.passed event for uat
    When I untick the uat sign-off box
    And I tick the uat sign-off box
    And I add the line "Notes from QA" to the end of the release issue
    Then nothing is posted
    And exactly one gate.passed event for uat is recorded
    And the release issue still ends with "Notes from QA"

  Scenario: B12 Deploy workflow finished
    Given release 0.1.0 is open in uat
    When the api deploy to uat runs
    Then the bot posts exactly one deploy.run event for api to uat with conclusion "success"
    And the api deploy item for uat is ticked

  Scenario: B14 Run already recorded
    Given release.bot is set in mishka.yml
    And the bot has recorded a deploy.run event for api to uat
    When I run "mishka sync"
    Then it exits with code 0
    And nothing is posted

  Scenario: B10 Push to an unrelated branch
    Given release 0.1.0 is open
    When a branch "e2e/ignore-me" with a new commit is pushed to api
    Then nothing is posted

  Scenario: B13 Non-deploy workflow
    Given release 0.1.0 is open
    When the CI run for the "e2e/ignore-me" branch of api finishes
    Then nothing is posted

  Scenario: B6 Push to a release source branch
    Given release 0.1.0 is open in uat
    When a commit is pushed to web develop
    Then the bot posts exactly one manifest.revised event naming only web
    And the manifest holds web's develop SHA
    And the bot posts precheck.result events for web only

  Scenario: B7 New manifest revision resets sign-off
    Given the bot has recorded a gate.passed event for uat
    And the manifest is past revision 1
    Then the status shows the uat gate "signoff" as "open"
    And the uat sign-off box is unticked

  Scenario: B8 Ticks survive a recheck
    Given I tick the api "Migrations reviewed" item in Prechecks
    When a commit is pushed to web develop
    Then the bot posts exactly one manifest.revised event naming only web
    And the api "Migrations reviewed" item in Prechecks is ticked

  Scenario: B9 New PR mid-release
    Given release 0.1.0 is open
    When a pull request is merged into api develop
    Then the bot posts exactly one manifest.revised event naming only api
    And the Testing sub-issue lists that pull request under api as added mid-release

  Scenario: B15 Wrong SHA deployed
    Given the Mishka rule is off for worker's uat
    When the worker deploy to uat runs from main
    Then the bot posts exactly one deploy.mismatch event for worker to uat with the main and manifest SHAs
    And the worker deploy item for uat is not ticked

  @second-account
  Scenario: B11 Config change in the meta repo
    Given release 0.1.0 is open in uat
    And the uat sign-off is not ticked
    When I add the second account to the uat approvers in mishka.yml
    And the second account ticks the uat sign-off box
    Then the bot posts exactly one gate.passed event for uat

  # The test plan expects a gate with two approvers to wait for both. Mishka passes a sign-off
  # gate when any one approver ticks it, so this case fails until the plan or the code changes.
  @second-account @known @plan-b5
  Scenario: B5 Gates still open
    Given the uat approvers are me and the second account
    And release 0.1.0 is cancelled
    And a commit is pushed to api develop
    And release 0.2.0 is open
    When I tick the uat sign-off box
    Then nothing is posted
    When the second account ticks the uat sign-off box
    Then the bot posts exactly one gate.passed event for uat
