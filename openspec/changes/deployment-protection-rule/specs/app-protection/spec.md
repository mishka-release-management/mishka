# Spec Delta

## Purpose

Defines how the Mishka App approves or rejects deploy jobs held by a deployment protection rule.

## ADDED Requirements

### Requirement: Deployment protection

Mishka SHALL approve a protected deployment only when the release's gates have passed and the SHA is in the manifest, as the release's trusted events record it. When several open releases list the repo, every one that changes it SHALL allow the deployment, one that leaves it unchanged in its trusted record has no say, and one that cannot be read never allows it.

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

#### Scenario: Manifest edited by hand
- **GIVEN** the SHA in the release issue's manifest was changed without a revision
- **WHEN** a deploy job targets uat with that SHA
- **THEN** Mishka rejects it with "the manifest in the release issue doesn't match its trusted record"

#### Scenario: Revision not recorded
- **GIVEN** a manifest revision was written and its event was not posted
- **WHEN** a deploy job targets uat with that revision's SHA
- **THEN** Mishka rejects it until `mishka refresh` has posted the revision

#### Scenario: Several releases
- **GIVEN** two open releases change demo-api
- **WHEN** a deploy job targets uat with a SHA that only one of them allows
- **THEN** Mishka rejects it with the other's reason

#### Scenario: Unchanged in one release
- **GIVEN** two open releases list demo-api and one records it as unchanged
- **WHEN** a deploy job targets uat with the SHA the other allows
- **THEN** Mishka approves it
