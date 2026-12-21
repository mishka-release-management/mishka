@suite-a
Feature: Suite A, the release lifecycle with the CLI
  Release 0.1.0 runs from open to close using only the CLI, acting as the test user. The App
  runs too, so every event must still be recorded exactly once. The scenarios run in this order
  because each one builds on the state the one before it left.

  Scenario: A1 Dry run writes nothing
    Given no release is open
    When I run "mishka open 0.1.0 --dry-run"
    Then it exits with code 0
    And it prints the planned operations as JSON
    And no release issue exists for 0.1.0

  Scenario: A2 Open a release
    Given no release is open
    When I run "mishka open 0.1.0"
    Then it exits with code 0
    And release 0.1.0 is now open in uat
    And it has the sub-issues Prechecks, Deploy and Testing
    And the manifest freezes each service's develop SHA as revision 1
    And the release.opened, manifest.revised and precheck.result events are posted by me

  Scenario: A3 Release already open
    Given release 0.1.0 is open
    When I run "mishka open 0.1.0"
    Then it exits with code 1
    And the output links the release issue
    And nothing is posted

  Scenario: A4 Status of the open release
    Given release 0.1.0 is open in uat
    When I run "mishka status --json"
    Then it exits with code 0
    And the status shows environment "uat" and each service's manifest SHA
    And the status shows the uat gate "signoff" as "open"
    When I run "mishka status"
    Then it exits with code 0
    And the output mentions "uat"

  Scenario: A5 Event log filter
    Given release 0.1.0 is open
    When I run "mishka log --type precheck.result --json"
    Then it exits with code 0
    And the log lists only precheck.result events, oldest first

  Scenario: A6 Nothing moved
    Given release 0.1.0 is open
    When I run "mishka refresh"
    Then it exits with code 0
    And nothing is posted
    And the release issue body is unchanged

  Scenario: A11 Promote with an open gate
    Given the uat sign-off is not ticked
    When I run "mishka promote prod"
    Then it exits with code 1
    And the output mentions "signoff"
    And release 0.1.0 is now open in uat

  Scenario: A12 Promote out of order
    Given release 0.1.0 is open in uat
    When I run "mishka promote uat"
    Then it exits with code 1
    And the output mentions "prod"

  Scenario: A13 Waive without a reason
    Given release 0.1.0 is open
    When I run "mishka waive signoff"
    Then it fails
    And the output mentions "--reason"
    And nothing is posted

  Scenario: A16 Close before the last environment
    Given release 0.1.0 is open in uat
    When I run "mishka close"
    Then it exits with code 1
    And the output mentions "promote to prod first"

  Scenario: A7 Sign-off gate passes
    Given release 0.1.0 is open in uat
    When I tick the uat sign-off box
    Then exactly one gate.passed event for uat is recorded

  Scenario: A8 Successful deploy recorded
    Given release 0.1.0 is open in uat
    When the api deploy to uat runs
    And I run "mishka sync"
    Then exactly one deploy.run event for api to uat with conclusion "success" is recorded
    And the api deploy item for uat is ticked

  Scenario: A9 Failed deploy
    Given release 0.1.0 is open in uat
    When the web deploy to uat runs and fails
    And I run "mishka sync"
    Then exactly one deploy.run event for web to uat with conclusion "failure" is recorded
    And the web deploy item for uat is not ticked
    When the web deploy to uat runs
    And I run "mishka sync"
    Then exactly one deploy.run event for web to uat with conclusion "success" is recorded
    And the web deploy item for uat is ticked

  Scenario: A10 Sync twice
    Given the worker deploy to uat has run
    And I have run "mishka sync"
    When I run "mishka sync"
    Then it exits with code 0
    And nothing is posted

  Scenario: A15 Promote after gates pass
    Given every uat gate has passed
    When I run "mishka promote prod"
    Then it exits with code 0
    And release 0.1.0 is now open in prod
    And the Deploy sub-issue has a prod item for each service
    And the release issue has a prod sign-off box

  Scenario: A17 Close with an open gate
    Given release 0.1.0 is open in prod
    And the prod sign-off is not ticked
    When I run "mishka close"
    Then it exits with code 1
    And the output mentions "signoff"

  Scenario: A18 Close a completed release
    Given release 0.1.0 is open in prod
    When I tick the prod sign-off box
    Then exactly one gate.passed event for prod is recorded
    When the api deploy to prod runs
    And the web deploy to prod runs
    And the worker deploy to prod runs
    And I run "mishka sync"
    And I run "mishka close"
    Then it exits with code 0
    And each changed service is tagged rel/0.1.0 on its manifest SHA
    And exactly one release.closed event is recorded
    And the release issue is closed as "completed"

  Scenario: A19 Close resumes
    Given release 0.1.0 is closed
    When I run "mishka close --version 0.1.0"
    Then nothing is posted
    And exactly one release.closed event is recorded

  Scenario: A14 Waive by an owner
    Given a commit is pushed to api develop
    And release 0.2.0 is open
    # --version: if A18 failed, 0.1.0 is still open; this case is about waiving, not picking.
    When I run "mishka waive signoff --env uat --version 0.2.0 --reason 'Tested on staging'"
    Then it exits with code 0
    And exactly one gate.waived event for uat with reason "Tested on staging" is recorded
    And the status shows the uat gate "signoff" as "waived"

  Scenario: A20 Cancel
    Given release 0.2.0 is open
    When I run "mishka cancel --version 0.2.0 --reason 'Blocking bug in payments'"
    Then it exits with code 0
    And exactly one release.cancelled event with reason "Blocking bug in payments" is recorded
    And the release issue is closed as "not_planned"
    And no service is tagged rel/0.2.0
