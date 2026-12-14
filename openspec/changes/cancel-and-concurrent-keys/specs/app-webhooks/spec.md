# Spec Delta

## ADDED Requirements

### Requirement: Handlers stop when cancelled

Core operations SHALL accept an AbortSignal and stop before their next GitHub write once it is aborted.

#### Scenario: Timed-out handler stops writing
- **GIVEN** a handler for release 42 times out
- **WHEN** the next task for release 42 starts
- **THEN** the timed-out handler makes no further writes

#### Scenario: Slow key lookup does not block others
- **GIVEN** keyOf for a push takes 20 seconds
- **WHEN** an event for release 57 arrives meanwhile
- **THEN** it is processed without waiting for that lookup
