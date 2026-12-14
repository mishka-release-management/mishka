# Spec Delta

## ADDED Requirements

### Requirement: Env keys precheck

Prechecks SHALL list keys added to or removed from the env schema file.

#### Scenario: Key added
- **GIVEN** demo-web env schema file ".env.example"
- **AND** develop adds the key "PAYMENTS_URL"
- **WHEN** prechecks run
- **THEN** an unticked item "New env keys configured" lists "PAYMENTS_URL"

#### Scenario: Key removed
- **GIVEN** develop removes the key "LEGACY_FLAG"
- **WHEN** prechecks run
- **THEN** the item lists "LEGACY_FLAG" as removed

#### Scenario: Env schema not configured
- **GIVEN** demo-api declares no env schema file
- **WHEN** prechecks run
- **THEN** a manual item "Check for new env keys" is rendered for demo-api

#### Scenario: Env schema file not found
- **GIVEN** demo-web declares the env schema file ".env.example"
- **AND** no such file exists at the release SHA
- **WHEN** prechecks run
- **THEN** a warning says the env schema file ".env.example" was not found
