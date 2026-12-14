# Spec Delta

## ADDED Requirements

### Requirement: Release owners

mishka.yml SHALL accept release.owners, a list of GitHub logins, and validation SHALL warn when it is missing.

#### Scenario: Owners missing
- **GIVEN** a mishka.yml without release.owners
- **WHEN** I run "mishka validate"
- **THEN** it passes with a warning that only the Mishka bot's events will be trusted
