# Spec Delta

## ADDED Requirements

### Requirement: Partial refresh

Refresh SHALL recompute only repos whose SHAs moved and SHALL flag PRs added mid-release.

#### Scenario: Only the moved repo is rechecked
- **GIVEN** demo-api moved and demo-web did not
- **WHEN** refresh runs
- **THEN** prechecks rerun for demo-api only
- **AND** demo-web's sections are byte-for-byte unchanged

#### Scenario: New PR mid-release
- **GIVEN** PR 21 merged into demo-api develop after the release opened
- **WHEN** refresh runs
- **THEN** PR 21 appears in the testing inventory labeled "added mid-release"

#### Scenario: Ticks survive a recheck
- **GIVEN** demo-api's "Migrations reviewed" item is ticked and its migration files did not change
- **WHEN** demo-api's prechecks rerun
- **THEN** the item stays ticked
