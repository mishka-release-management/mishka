# Spec Delta

## ADDED Requirements

### Requirement: Re-answer waiting deploys

Reconcile SHALL answer every deploy job of a release repo that is still waiting on Mishka's protection rule.

#### Scenario: Request missed during a restart
- **GIVEN** a deploy job for demo-api targets prod and waits on Mishka's rule
- **AND** its deployment_protection_rule delivery was missed
- **WHEN** reconcile runs
- **THEN** Mishka answers it exactly as the webhook handler would

#### Scenario: Nothing waiting
- **WHEN** reconcile runs and no job waits
- **THEN** it makes zero write calls
