# Spec Delta

## ADDED Requirements

### Requirement: Compare branches

The compare adapter SHALL report commits ahead and behind and every changed file between two refs, where changed files are those changed on the source since it diverged from the target.

#### Scenario: Source ahead of target
- **GIVEN** acme/api has 3 commits on develop that are not on main
- **WHEN** I compare target "main" to source "develop"
- **THEN** the result lists 3 commits ahead, 0 behind, and the changed file paths

#### Scenario: More than 300 changed files
- **GIVEN** the comparison touches 450 files
- **WHEN** I compare the refs
- **THEN** all 450 file paths are returned

#### Scenario: More than 250 commits ahead
- **GIVEN** develop is 320 commits ahead of main
- **WHEN** I compare the refs
- **THEN** all 320 commits are returned in order, oldest first

#### Scenario: Target has commits the source lacks
- **GIVEN** main has 2 commits that are not on develop
- **AND** develop has 1 commit that is not on main
- **WHEN** I compare target "main" to source "develop"
- **THEN** the result lists 1 commit ahead and 2 behind
- **AND** the changed files include only files changed by the develop commit

#### Scenario: Unchanged repo
- **GIVEN** develop and main point at the same commit
- **WHEN** I compare the refs
- **THEN** the result lists 0 commits ahead, 0 behind and no changed files

#### Scenario: Unknown ref
- **GIVEN** acme/api has no branch "release"
- **WHEN** I compare target "main" to source "release"
- **THEN** the call fails with an error naming the repo and the ref "release"
