# Spec Delta

## ADDED Requirements

### Requirement: Promote and waive

Promoting to an environment SHALL require the previous environment's gates to pass, and a waiver SHALL require a release owner and a reason (Blaise decided in #112 that only the bot and release owners can override or waive).

#### Scenario: Promote after gates pass
- **GIVEN** every uat gate has passed
- **WHEN** I run "mishka promote prod"
- **THEN** the prod deploy checklist is rendered
- **AND** a gate.passed event is posted for uat

#### Scenario: Promote with an open gate
- **GIVEN** the uat sign-off gate is open
- **WHEN** I run "mishka promote prod"
- **THEN** it exits with code 1 and lists the open gate

#### Scenario: Waive by an owner
- **GIVEN** I am a release owner
- **WHEN** I run "mishka waive cr-approved --reason 'CAB approved offline, CHG0012345'"
- **THEN** a gate.waived event records me, the gate and the reason

#### Scenario: Waive by a non-owner
- **GIVEN** I am not a release owner
- **WHEN** I run "mishka waive cr-approved --reason 'urgent'"
- **THEN** it exits with code 1 and nothing is recorded

#### Scenario: Waive without a reason
- **WHEN** I run "mishka waive cr-approved"
- **THEN** it exits with code 1 and asks for --reason

#### Scenario: Promote out of order
- **GIVEN** the release is in uat and the environments are uat, staging, prod
- **WHEN** I run "mishka promote prod"
- **THEN** it exits with code 1 and names staging as the next environment
