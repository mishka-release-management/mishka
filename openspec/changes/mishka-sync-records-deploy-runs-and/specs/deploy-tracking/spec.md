# Spec Delta

## Purpose

Defines how Mishka records deploy runs against the release manifest.

## ADDED Requirements

### Requirement: Deploy sync

`mishka sync` SHALL record each deploy run against the manifest and SHALL flag deploys of SHAs outside it.

#### Scenario: Successful deploy recorded
- **GIVEN** demo-api deploy.yml ran for manifest SHA "def456" to uat and succeeded
- **WHEN** sync runs
- **THEN** a deploy.run event records the run ID, SHA, environment and conclusion
- **AND** the uat deploy item for demo-api is ticked by Mishka

#### Scenario: Wrong SHA deployed
- **GIVEN** demo-api deployed SHA "abc999", which is not in the manifest
- **WHEN** sync runs
- **THEN** a deploy.mismatch event names both SHAs
- **AND** the deploy item shows a mismatch warning

#### Scenario: Failed deploy
- **GIVEN** the demo-web deploy run failed
- **WHEN** sync runs
- **THEN** the event records conclusion "failure" with a link to the run
- **AND** the deploy item stays unticked

#### Scenario: Sync twice
- **GIVEN** sync has recorded every run
- **WHEN** sync runs again
- **THEN** no event is posted and no body changes
