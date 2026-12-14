# Spec Delta

## ADDED Requirements

### Requirement: init writes owners

`mishka init` SHALL write release.owners with the current user.

#### Scenario: Owners from init
- **WHEN** I run "mishka init"
- **THEN** the generated mishka.yml lists me in release.owners
