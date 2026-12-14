# Spec Delta

## ADDED Requirements

### Requirement: Find the open release

Mishka SHALL find the open release issue in the meta repo by its label and manifest block, and SHALL ask which one when more than one is open.

#### Scenario: One open release
- **GIVEN** one open issue labelled "release" whose body holds a manifest
- **WHEN** the open release is looked up
- **THEN** that issue is returned

#### Scenario: Two open releases
- **GIVEN** open release issues for 1.4.0 and 1.5.0
- **WHEN** the open release is looked up without a version
- **THEN** it fails, naming both versions and asking for --version
