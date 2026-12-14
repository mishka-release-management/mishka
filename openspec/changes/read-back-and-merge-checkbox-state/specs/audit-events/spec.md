# Spec Delta

## ADDED Requirements

### Requirement: Checklist change events

Mishka SHALL record each re-render that unticks or removes a ticked item as one `checklist.changed` event per section.

#### Scenario: Render a checklist.changed event
- **GIVEN** a "checklist.changed" event for section "precheck:api" with one reset item and one removed item
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text names both items and why each changed
