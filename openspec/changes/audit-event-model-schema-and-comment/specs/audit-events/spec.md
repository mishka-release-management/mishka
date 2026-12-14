# Spec Delta

## Purpose

Defines Mishka's audit events: the append-only comments on a release issue that record every state change, each with a readable sentence and a machine-readable header.

## ADDED Requirements

### Requirement: Audit events

Mishka SHALL record every state change as an append-only comment with a machine-readable event header.

#### Scenario: Render each event type: release.opened
- **GIVEN** a "release.opened" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: manifest.revised
- **GIVEN** a "manifest.revised" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: precheck.result
- **GIVEN** a "precheck.result" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: deploy.run
- **GIVEN** a "deploy.run" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: deploy.mismatch
- **GIVEN** a "deploy.mismatch" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: gate.passed
- **GIVEN** a "gate.passed" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: gate.waived
- **GIVEN** a "gate.waived" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: tag.created
- **GIVEN** a "tag.created" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Render each event type: backmerge.required
- **GIVEN** a "backmerge.required" event with valid fields
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text is one or two readable sentences

#### Scenario: Parse events back
- **GIVEN** an issue with 5 Mishka event comments and 3 human comments
- **WHEN** events are read from the issue
- **THEN** exactly 5 events are returned in posting order

### Requirement: Damaged event headers

Mishka SHALL refuse to read an audit trail whose event header is damaged, and SHALL name the comment.

#### Scenario: Corrupt event header
- **GIVEN** a comment that starts with a mishka:event header whose JSON is invalid
- **WHEN** events are read from the issue
- **THEN** reading fails with an error that names the comment's URL
