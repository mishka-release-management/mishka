# Spec Delta

## ADDED Requirements

### Requirement: Migrations precheck

Prechecks SHALL list changed migration files, or render a manual item when no migrations path is configured.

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
