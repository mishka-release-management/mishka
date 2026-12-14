# Spec Delta

## Purpose

Defines how the Mishka App approves or rejects deploy jobs held by a deployment protection rule.

## ADDED Requirements

### Requirement: Deployment protection

Mishka SHALL approve a protected deployment only when the release's gates have passed and the SHA is in the manifest.

#### Scenario: Gates open
- **GIVEN** prod has the Mishka protection rule
- **AND** release 1.4.0's uat gates are not all passed
- **WHEN** a deploy job targets prod with a manifest SHA
- **THEN** the job stays waiting
- **AND** Mishka responds "rejected" listing the open gates

#### Scenario: Gates passed
- **GIVEN** every uat gate has passed and prod is promoted
- **WHEN** a deploy job targets prod with demo-api's manifest SHA
- **THEN** Mishka approves and the job runs

#### Scenario: SHA outside the manifest
- **WHEN** a deploy job targets prod with a SHA not in the manifest
- **THEN** Mishka rejects it naming the expected SHA

#### Scenario: No open release
- **GIVEN** no release is open
- **WHEN** a deploy job targets prod
- **THEN** Mishka rejects it with "no open release covers this deploy"

#### Scenario: First environment
- **GIVEN** release 1.4.0 is open in uat
- **WHEN** a deploy job targets uat with demo-api's manifest SHA
- **THEN** Mishka approves it
