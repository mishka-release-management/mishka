# Spec Delta

## Purpose

Defines release gates: the sign-offs and command checks each environment must pass, and how Mishka decides from the release record whether each one has passed.

## ADDED Requirements

### Requirement: Gates

Mishka SHALL evaluate sign-off and command gates per environment from the release record.

#### Scenario: Sign-off gate passes
- **GIVEN** environment "uat" has a sign-off gate with approvers "@blaise"
- **WHEN** @blaise ticks the uat sign-off box
- **THEN** the gate evaluates as passed

#### Scenario: Sign-off by a non-approver
- **GIVEN** @someone-else ticks the uat sign-off box
- **WHEN** gates evaluate
- **THEN** the gate stays open
- **AND** an audit comment notes the box was ticked by someone who is not an approver

#### Scenario: Command gate
- **GIVEN** environment "prod" has a command gate "check_cr.sh"
- **AND** the hook returns status "pass"
- **WHEN** gates evaluate
- **THEN** the gate is passed and the hook summary is recorded

#### Scenario: Waived gate
- **GIVEN** a gate.waived event for gate "cr-approved" in prod after the latest manifest revision
- **WHEN** gates evaluate
- **THEN** the gate evaluates as waived

#### Scenario: New manifest revision resets sign-off
- **GIVEN** @blaise signed off uat at manifest rev 1
- **AND** refresh moved api to a new SHA in rev 2
- **WHEN** gates evaluate
- **THEN** the uat sign-off gate is open again

#### Scenario: Passed is recorded once
- **GIVEN** the uat sign-off gate already has a gate.passed event for the current revision
- **WHEN** gates evaluate again
- **THEN** no second gate.passed event is produced
