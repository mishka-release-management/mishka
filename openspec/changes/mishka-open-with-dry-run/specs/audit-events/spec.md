# Spec Delta

## ADDED Requirements

### Requirement: Precheck details and comment size

precheck.result SHALL accept optional markdown details, and every event comment SHALL fit GitHub's comment size limit.

#### Scenario: Hook details recorded
- **GIVEN** a precheck hook returns details
- **WHEN** its precheck.result comment is rendered
- **THEN** the visible text includes the details

#### Scenario: Oversized details cut
- **GIVEN** a precheck.result whose details would push the comment past 65,536 characters
- **WHEN** the comment is rendered
- **THEN** the details are cut with a note, the header stays whole, and the comment fits
