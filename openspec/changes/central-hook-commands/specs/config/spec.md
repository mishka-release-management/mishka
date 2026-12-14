# Spec Delta

## ADDED Requirements

### Requirement: Hook commands are defined only centrally

Mishka SHALL accept executable hook commands only in the meta repo's mishka.yml; a service repo's .mishka.yml SHALL hold data only and MAY name central prechecks by ID.

#### Scenario: Central precheck
- **GIVEN** mishka.yml defines precheck "feature-flags" with command "python scripts/check_flags.py"
- **WHEN** the config loads
- **THEN** it is valid and "feature-flags" is a precheck

#### Scenario: Command in a service repo is rejected
- **GIVEN** demo-api's .mishka.yml has a precheck with a "run" command
- **WHEN** the config loads
- **THEN** it fails with an error naming demo-api's .mishka.yml and saying to define the command in the meta repo's mishka.yml and list its ID instead

#### Scenario: Unknown precheck ID
- **GIVEN** demo-api's .mishka.yml lists precheck "no-such-check"
- **AND** mishka.yml defines no precheck with that ID
- **WHEN** the config loads
- **THEN** it fails with an error naming demo-api and "no-such-check"
