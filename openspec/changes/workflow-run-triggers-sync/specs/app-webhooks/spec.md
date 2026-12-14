# Spec Delta

## ADDED Requirements

### Requirement: Run sync

A completed deploy workflow run SHALL trigger sync for its repo.

#### Scenario: Deploy workflow finished
- **GIVEN** release 1.4.0 is open
- **WHEN** a deploy.yml run completes in demo-web
- **THEN** sync runs for demo-web and posts a deploy.run event

#### Scenario: Non-deploy workflow
- **WHEN** a ci.yml run completes in demo-web
- **THEN** nothing runs

#### Scenario: Run already recorded
- **GIVEN** the deploy.yml run was already recorded by a sync
- **WHEN** its workflow_run webhook arrives
- **THEN** nothing is written
