@suite-c
Feature: Suite C, the deployment protection rule
  Every service's uat and prod environment has the App's custom protection rule. Mishka's
  verdict is read from the run's approvals, because GitHub only shows "This job failed" when it
  rejects one (K13).

  Scenario: C1 First environment
    Given release 0.1.0 is open in uat
    When the api deploy to uat starts
    Then Mishka approves the deploy
    And the review comment mentions "release 0.1.0"
    And the review comment names api's manifest SHA
    And the deploy run succeeds

  Scenario: C2 Gates open
    Given release 0.1.0 is open in uat
    And the uat sign-off is not ticked
    When the api deploy to prod starts
    Then Mishka rejects the deploy
    And the review comment mentions "promote to prod first"
    And the review comment mentions "uat/signoff"

  Scenario: C5 SHA outside the manifest
    Given release 0.1.0 is open in uat
    When the api deploy to uat starts from main
    Then Mishka rejects the deploy
    And the review comment names api's manifest SHA and its main SHA

  Scenario: C8 Manifest edited by hand
    Given release 0.1.0 is open in uat
    And I change api's SHA in the release issue's manifest to its main SHA
    When the api deploy to uat starts from main
    Then Mishka rejects the deploy
    And the review comment mentions "doesn't match its trusted record"

  Scenario: C3 Signed off but not promoted
    Given release 0.1.0 is open in uat
    When I tick the uat sign-off box
    Then the bot posts exactly one gate.passed event for uat
    When the api deploy to prod starts
    Then Mishka rejects the deploy
    And the review comment mentions "promote to prod first"
    And the review comment does not mention "uat/signoff"

  Scenario: C4 Gates passed
    Given every uat gate has passed
    When I run "mishka promote prod"
    Then it exits with code 0
    When I tick the prod sign-off box
    Then the bot posts exactly one gate.passed event for prod
    When the api deploy to prod starts
    Then Mishka approves the deploy
    And the deploy run succeeds

  Scenario: C9 Several releases
    Given a commit is pushed to api develop
    And release 0.2.0 is open
    When the api deploy to uat starts from develop
    Then Mishka rejects the deploy
    And the review comment names api's manifest SHA in release 0.1.0
    When I run "mishka cancel --version 0.2.0 --reason 'e2e cleanup'"
    Then it exits with code 0

  Scenario: C10 Repo not in any release
    Given release 0.1.0 is open in prod
    And worker is removed from mishka.yml
    When the worker deploy to uat starts
    Then Mishka rejects the deploy
    And the review comment mentions "no open release covers this deploy"

  Scenario: C7 Release already closed
    Given release 0.1.0 is open in prod
    When the web deploy to prod runs
    And the worker deploy to prod runs
    And I run "mishka sync"
    And I run "mishka close"
    Then it exits with code 0
    When the api deploy to prod starts
    Then Mishka rejects the deploy
    And the review comment mentions "was closed" or "no open release covers this deploy"

  Scenario: C6 No open release
    Given no release is open
    When the api deploy to prod starts
    Then Mishka rejects the deploy
    And the review comment mentions "no open release covers this deploy"
