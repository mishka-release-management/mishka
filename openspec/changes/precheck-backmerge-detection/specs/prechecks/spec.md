# Spec Delta

## ADDED Requirements

### Requirement: Backmerge detection

Prechecks SHALL list target-branch commits that are missing from the source branch, unless together they change no file.

#### Scenario: Hotfix missing from source
- **GIVEN** demo-worker main has 1 commit that is not on develop
- **WHEN** prechecks run
- **THEN** a "Backmerge required" item lists that commit for demo-worker
- **AND** a backmerge.required event is posted

#### Scenario: No drift
- **GIVEN** every commit on main is also on develop
- **WHEN** prechecks run
- **THEN** the backmerge check passes for that repo

#### Scenario: Only merge commits on the target
- **GIVEN** the only commits on main that are not on develop are merges of develop, which change no file
- **WHEN** prechecks run
- **THEN** the backmerge check passes with "Only merge commits on main; nothing to merge back"
- **AND** no backmerge.required event is posted
