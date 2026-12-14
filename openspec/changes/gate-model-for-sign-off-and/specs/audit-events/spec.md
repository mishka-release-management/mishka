# Spec Delta

## ADDED Requirements

### Requirement: Ignored sign-off events

Mishka SHALL record a sign-off box ticked by someone who is not an approver as a `signoff.ignored` event.

#### Scenario: Render a signoff.ignored event
- **GIVEN** a "signoff.ignored" event for gate "signoff" in uat, ticked by "someone-else"
- **WHEN** it is rendered as a comment
- **THEN** the comment starts with a hidden mishka:event header containing the event JSON
- **AND** the visible text says who ticked the box and that they are not an approver
