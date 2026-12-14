# Spec Delta

## ADDED Requirements

### Requirement: Locked deploy environments

The Deploy sub-issue SHALL render environments after the release's current environment as locked, with no checkboxes.

#### Scenario: Prod locked during uat
- **GIVEN** the release is in uat
- **WHEN** the Deploy sub-issue renders
- **THEN** the prod section says it unlocks when the uat gates pass, and has no checkboxes
