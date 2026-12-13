# Spec Delta

## ADDED Requirements

### Requirement: Deploy checklist

Mishka SHALL render deploy steps in the configured order, with parallel groups and links to each repo's deploy workflow.

#### Scenario: Sequential and parallel steps
- **GIVEN** deploy_order "api" then ["web", "worker"]
- **WHEN** the uat deploy checklist renders
- **THEN** step 1 is api and step 2 groups web and worker
- **AND** each item links to that repo's deploy workflow with environment "uat"

#### Scenario: Unchanged repo
- **GIVEN** worker is unchanged in this release
- **WHEN** the checklist renders
- **THEN** worker shows "No changes, skipped" with no checkbox

#### Scenario: Repo without a deploy workflow
- **GIVEN** web has no deploy block in either config file
- **WHEN** the checklist renders
- **THEN** web is an unticked checkbox with the note "no deploy workflow configured"
