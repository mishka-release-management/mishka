# Spec Delta

## ADDED Requirements

### Requirement: Names usable as IDs

Mishka SHALL accept only repo and environment names made of letters, digits, `.`, `_` and `-`.

#### Scenario: Name with a space
- **GIVEN** a mishka.yml with a repo named "my api"
- **WHEN** it is validated
- **THEN** validation fails at repos[0].name with a message listing the allowed characters

#### Scenario: Valid names still pass
- **GIVEN** the MVP spec example config
- **WHEN** it is validated
- **THEN** it passes

#### Scenario: Environment name with a colon
- **GIVEN** a mishka.yml with an environment named "prod:eu"
- **WHEN** it is validated
- **THEN** validation fails at environments[0].name
