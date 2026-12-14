# Spec Delta

## Purpose

Defines the built-in checks Mishka runs on each repo when a release opens, and what each one reports.

## ADDED Requirements

### Requirement: Commits ahead

Prechecks SHALL report commits ahead per repo and SHALL mark repos with no changes as unchanged.

#### Scenario: Repo with changes
- **GIVEN** demo-api develop is 4 commits ahead of main
- **WHEN** prechecks run
- **THEN** demo-api shows "4 commits ahead" with a compare link and status "changed"

#### Scenario: Repo with no changes
- **GIVEN** demo-worker develop has no commits that are not on main
- **WHEN** prechecks run
- **THEN** demo-worker has status "unchanged"
- **AND** it is excluded from the deploy checklist

### Requirement: Precheck engine

The engine SHALL run every built-in check on a repo in a fixed order, record each result as a precheck.result event, and report a check that throws as failed without stopping the others.

#### Scenario: Results are recorded
- **GIVEN** a repo whose checks all run
- **WHEN** prechecks run
- **THEN** one precheck.result event is returned for each item, in order

#### Scenario: A check fails to run
- **GIVEN** one built-in check throws
- **WHEN** prechecks run
- **THEN** that check's item has status "fail" and names the error
- **AND** the remaining checks still run
