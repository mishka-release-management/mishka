# Spec Delta

## ADDED Requirements

### Requirement: Config errors surface at validation

Mishka SHALL reject duplicate gate IDs within an environment at validation.

#### Scenario: Duplicate gate IDs
- **GIVEN** the prod environment has two sign-off gates and neither has an id
- **WHEN** mishka.yml is validated
- **THEN** validation fails at environments[1].gates[1] naming the duplicate id and suggesting an explicit id
