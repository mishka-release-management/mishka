# Spec Delta

## ADDED Requirements

### Requirement: Event prose mentions nobody

The visible text of an event comment SHALL NOT notify anyone because of an `@name` in the event's data.

#### Scenario: An @name in event prose does not notify
- **GIVEN** a "precheck.result" event whose summary contains "@types/node"
- **WHEN** the event comment is rendered
- **THEN** the visible text does not mention anyone
- **AND** the event reads back with its summary unchanged
