# Spec Delta

## ADDED Requirements

### Requirement: Runs since a time

The adapter SHALL list a workflow's runs created since a given time, each with its head SHA and deployment environment.

#### Scenario: Runs of several SHAs
- **GIVEN** deploy.yml ran for "def456" and "abc999" since the release opened
- **WHEN** runs since that time are listed
- **THEN** both runs are returned with their head SHAs
