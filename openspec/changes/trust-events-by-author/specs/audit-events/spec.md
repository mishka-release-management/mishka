# Spec Delta

## ADDED Requirements

### Requirement: Trusted event authors

Mishka SHALL read audit events only from comments written by an author it trusts: the App's bot account in App mode, and the release owners listed in mishka.yml.

#### Scenario: Forged event ignored
- **GIVEN** a comment by a user who is not trusted holds a valid gate.waived header
- **WHEN** events are read from the issue
- **THEN** the event is not returned
- **AND** a warning names the comment

#### Scenario: Bot events trusted
- **GIVEN** App mode and an event comment by mishka[bot]
- **WHEN** events are read
- **THEN** the event is returned

#### Scenario: Owner events trusted
- **GIVEN** release owners ["@blaise"] and an event comment by blaise
- **WHEN** events are read
- **THEN** the event is returned

### Requirement: Only owners waive

A gate.waived event SHALL count only when a release owner made it: posted by an owner, or posted by the bot with an owner as its actor.

#### Scenario: Bot waiver for a non-owner
- **GIVEN** a gate.waived event posted by mishka[bot] with actor "mallory", who is not an owner
- **WHEN** gates are evaluated
- **THEN** the gate is not waived

#### Scenario: Writer is not an owner
- **GIVEN** self-managed mode and a token whose user is not a release owner
- **WHEN** I run a command that posts audit events
- **THEN** it exits with code 1 before writing anything and says to add the user to release.owners
