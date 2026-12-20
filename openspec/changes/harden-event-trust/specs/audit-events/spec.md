# Spec Delta

## ADDED Requirements

### Requirement: Edited events are not trusted

Mishka SHALL ignore an event comment that was edited after it was posted.

#### Scenario: Edited event ignored
- **GIVEN** an owner's event comment that someone edited
- **WHEN** events are read
- **THEN** the event is not returned and a warning names the comment
