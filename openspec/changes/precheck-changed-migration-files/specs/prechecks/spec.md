# Spec Delta

## ADDED Requirements

### Requirement: Migrations precheck

Prechecks SHALL list changed migration files, or render a manual item when no migrations path is configured. Migration globs are relative to the repo root: a leading `./` SHALL be ignored, a trailing `/` SHALL cover everything under the directory, and a leading `/` SHALL fail the check.

#### Scenario: Migration added
- **GIVEN** demo-api has migrations path "db/migrations/**"
- **AND** develop adds "db/migrations/0042_add_index.sql"
- **WHEN** prechecks run
- **THEN** an unticked item "Migrations reviewed" lists that file

#### Scenario: Hook not configured
- **GIVEN** demo-web declares no migrations path
- **WHEN** prechecks run
- **THEN** a manual item "Check for migrations" is rendered for demo-web

#### Scenario: No migration changes
- **GIVEN** demo-api has migrations path "db/migrations/**"
- **AND** develop changes no file under it
- **WHEN** prechecks run
- **THEN** the migrations check passes for demo-api

#### Scenario: Glob written with a leading ./ or a trailing slash
- **GIVEN** demo-api has migrations paths "./db/migrations/**" and "./schema/"
- **AND** develop adds a file under each
- **WHEN** prechecks run
- **THEN** both files are listed

#### Scenario: Glob written with a leading slash
- **GIVEN** demo-api has migrations path "/schema/**"
- **WHEN** prechecks run
- **THEN** the migrations check fails, saying globs are relative to the repo root
