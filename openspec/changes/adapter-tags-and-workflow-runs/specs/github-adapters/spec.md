# Spec Delta

## ADDED Requirements

### Requirement: Tags and runs

The tags and runs adapter SHALL create tags without ever moving an existing tag and SHALL list workflow runs for a commit SHA.

#### Scenario: Create a tag
- **WHEN** I create tag "rel/1.4.0" on SHA "def456" in acme/api
- **THEN** the tag exists pointing at "def456"

#### Scenario: Tag already exists
- **GIVEN** tag "rel/1.4.0" exists on a different SHA
- **WHEN** I create tag "rel/1.4.0" on "def456"
- **THEN** the call fails with an error naming both SHAs and no tag is moved

#### Scenario: Tag already on the same SHA
- **GIVEN** tag "rel/1.4.0" already points at "def456"
- **WHEN** I create tag "rel/1.4.0" on "def456"
- **THEN** the call succeeds and makes no write

#### Scenario: Runs for a SHA
- **GIVEN** two runs of deploy.yml for SHA "def456"
- **WHEN** I list runs of deploy.yml for "def456"
- **THEN** both runs are returned with id, conclusion, environment input and timestamps

#### Scenario: Run environment unknown
- **GIVEN** a run of deploy.yml for "def456" whose jobs declare no environment
- **WHEN** I list runs of deploy.yml for "def456"
- **THEN** the run is returned with environment empty, and nothing fails

#### Scenario: No runs
- **GIVEN** deploy.yml has never run for SHA "abc999"
- **WHEN** I list runs of deploy.yml for "abc999"
- **THEN** an empty list is returned
