# Spec Delta

## ADDED Requirements

### Requirement: Team approvers

Mishka SHALL accept a sign-off from any member of a team listed as an approver.

#### Scenario: Team member signs off
- **GIVEN** uat's sign-off approvers are ["@acme/release-managers"]
- **AND** @dana is a member of that team
- **WHEN** @dana ticks the uat sign-off box
- **THEN** the gate evaluates as passed
