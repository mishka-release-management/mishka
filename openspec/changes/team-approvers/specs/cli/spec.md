# Spec Delta

## ADDED Requirements

### Requirement: Doctor checks team access

`mishka doctor` SHALL report a missing org member read permission when a team is an approver.

#### Scenario: Doctor reports the needed permission
- **GIVEN** a team approver and a token without org member read access
- **WHEN** I run "mishka doctor"
- **THEN** it reports the missing permission
