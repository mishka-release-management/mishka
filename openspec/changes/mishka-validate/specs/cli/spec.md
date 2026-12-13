# Spec Delta

## ADDED Requirements

### Requirement: mishka validate

`mishka validate` SHALL fail with a specific message for any config, repo or branch problem.

#### Scenario: Valid setup
- **GIVEN** the demo org config
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 0 and prints one OK line per repo

#### Scenario: Broken config: a repo that does not exist
- **GIVEN** a config with a repo that does not exist
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the repo name

#### Scenario: Broken config: a source branch that is missing
- **GIVEN** a config with a source branch that is missing
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the repo and branch name

#### Scenario: Broken config: deploy_order naming an unknown repo
- **GIVEN** a config with deploy_order naming an unknown repo
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names the unknown name

#### Scenario: Several problems reported together
- **GIVEN** a config where repo "api" does not exist and repo "web" has no branch "develop"
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1
- **AND** the output names both problems

#### Scenario: JSON output
- **GIVEN** a valid config
- **WHEN** I run "mishka validate --json"
- **THEN** it prints a JSON object with "ok" true and one entry per repo

#### Scenario: No config file
- **GIVEN** a directory with no mishka.yml
- **WHEN** I run "mishka validate"
- **THEN** it exits with code 1 and suggests "mishka init"
