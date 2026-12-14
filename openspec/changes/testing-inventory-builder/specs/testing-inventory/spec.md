# Spec Delta

## Purpose

Defines how Mishka builds the list of pull requests to test in a release.

## ADDED Requirements

### Requirement: Testing inventory

Mishka SHALL list the PRs to validate since the last release tag, filtered by label and grouped by repo.

#### Scenario: PRs since the last release
- **GIVEN** the last release tag "rel/1.3.0" in demo-api
- **AND** PRs 12 and 14 merged since, labeled "feature" and "chore"
- **AND** testing.exclude_labels contains "chore"
- **WHEN** the inventory builds
- **THEN** demo-api lists PR 12 as a checkbox with title and author
- **AND** PR 14 is not listed

#### Scenario: First release
- **GIVEN** demo-web has no release tags
- **WHEN** the inventory builds
- **THEN** PRs merged in the last 30 days are listed
- **AND** a note says no previous release tag was found

#### Scenario: Include labels
- **GIVEN** testing.include_labels is ["feature", "bug"]
- **AND** a PR merged since the last release has neither label
- **WHEN** the inventory builds
- **THEN** that PR is not listed

#### Scenario: Unchanged repo
- **GIVEN** demo-worker's manifest status is "unchanged"
- **WHEN** the inventory builds
- **THEN** demo-worker lists no PRs, with a note that it has no changes in this release
- **AND** no API call is made for it
