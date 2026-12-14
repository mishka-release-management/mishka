# Spec Delta

## ADDED Requirements

### Requirement: Gates section

Mishka SHALL render each environment's gates in the release issue, with a checkbox for each sign-off gate.

#### Scenario: Gates render per environment
- **GIVEN** uat has a sign-off gate and prod has a command gate and a sign-off gate
- **WHEN** the release issue renders
- **THEN** it has sections "gates:uat" and "gates:prod"
- **AND** each sign-off gate is an item "gate:<environment>:<gate-id>" listing its approvers without mentioning them
