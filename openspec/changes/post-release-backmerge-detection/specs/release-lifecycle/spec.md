# Spec Delta

## ADDED Requirements

### Requirement: Post-release backmerge

Mishka SHALL add a post-release backmerge item for any shipped SHA missing from its source branch.

#### Scenario: Fix landed on main during the release
- **GIVEN** demo-api's shipped SHA is on main but not on develop
- **WHEN** close runs
- **THEN** a "Post-release backmerge" item is added for demo-api
- **AND** a backmerge.required event is posted

#### Scenario: No drift
- **GIVEN** every shipped SHA is on its source branch
- **WHEN** close runs
- **THEN** no backmerge item is added

#### Scenario: Run twice
- **GIVEN** post-release backmerge detection has run once
- **WHEN** it runs again with nothing changed
- **THEN** nothing is written or posted
