# Spec Delta

## ADDED Requirements

### Requirement: Central prechecks per repo

Mishka SHALL run a central precheck for a changed repo when the precheck's repos list names it or the repo's .mishka.yml lists its ID, and SHALL run it from the meta repo checkout.

#### Scenario: Precheck listed centrally
- **GIVEN** precheck "feature-flags" has repos ["demo-api"]
- **WHEN** prechecks run for demo-api and demo-web
- **THEN** "feature-flags" runs for demo-api only

#### Scenario: Service repo opts in
- **GIVEN** demo-web's .mishka.yml lists "feature-flags"
- **WHEN** prechecks run for demo-web
- **THEN** "feature-flags" runs for demo-web with demo-web's hook input

#### Scenario: Service repo cannot change the command
- **GIVEN** a commit to demo-api's develop changes its .mishka.yml
- **WHEN** prechecks run
- **THEN** every command that runs comes from the meta repo's mishka.yml
