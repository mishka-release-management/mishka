# Spec Delta

## ADDED Requirements

### Requirement: Config loading

Mishka SHALL merge central and per-repo config so the central file wins on conflicts, and SHALL reject unknown keys.

#### Scenario: Repo file supplies repo facts
- **GIVEN** mishka.yml lists repo "api" without hooks
- **AND** acme/api contains .mishka.yml with migrations "db/migrations/**"
- **WHEN** config is loaded
- **THEN** repo "api" has migrations path "db/migrations/**"

#### Scenario: Central file wins on conflict
- **GIVEN** mishka.yml sets repo "api" deploy workflow "deploy.yml"
- **AND** acme/api .mishka.yml sets deploy workflow "release.yml"
- **WHEN** config is loaded
- **THEN** repo "api" uses "deploy.yml"
- **AND** a warning names the overridden key

#### Scenario: Repo file fills a key the central file leaves out
- **GIVEN** mishka.yml lists repo "web" with no deploy block
- **AND** acme/web .mishka.yml sets deploy workflow "release.yml"
- **WHEN** config is loaded
- **THEN** repo "web" uses "release.yml"
- **AND** no warning is returned

#### Scenario: Unknown keys are errors
- **GIVEN** .mishka.yml in acme/web contains the key "migratons"
- **WHEN** config is loaded
- **THEN** loading fails with an error naming "migratons" and the file path

#### Scenario: Missing repo file
- **GIVEN** acme/worker has no .mishka.yml
- **WHEN** config is loaded
- **THEN** loading succeeds and repo "worker" has no optional hooks

### Requirement: Where config is read from

Mishka SHALL read `.mishka.yml` from each repo's configured source branch, and SHALL report every repo whose file fails to parse in one error rather than stopping at the first.

#### Scenario: Repo file read from the source branch
- **GIVEN** repo "api" has source "develop"
- **AND** .mishka.yml on develop differs from the one on main
- **WHEN** config is loaded
- **THEN** the develop version is used

#### Scenario: Several broken repo files
- **GIVEN** .mishka.yml in acme/web and acme/worker both contain unknown keys
- **WHEN** config is loaded
- **THEN** loading fails with one error that lists both files and their keys
