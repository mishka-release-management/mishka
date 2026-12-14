# Spec Delta

## ADDED Requirements

### Requirement: Checkbox state merge

Mishka SHALL preserve people's checkbox state across re-renders unless the underlying fact changed.

#### Scenario: Ticked box survives a refresh
- **GIVEN** item "precheck:api:migrations" is ticked by a person
- **AND** the underlying migration list has not changed
- **WHEN** the section is re-rendered
- **THEN** the item is still ticked

#### Scenario: Fact changed under a ticked box
- **GIVEN** item "precheck:api:migrations" is ticked
- **AND** a second migration file is added to develop
- **WHEN** the section is re-rendered
- **THEN** the item is unticked and lists both files
- **AND** an audit comment explains why it was reset

#### Scenario: Item removed
- **GIVEN** item "testing:web:pr-14" is ticked
- **AND** PR 14 is no longer in the release
- **WHEN** the section is re-rendered
- **THEN** the item is gone and an audit comment records its removal

#### Scenario: Property test
- **GIVEN** 1,000 random combinations of ticked items and unchanged facts
- **WHEN** sections are re-rendered
- **THEN** no ticked item with unchanged facts is ever unticked

#### Scenario: Marker text inside a value
- **GIVEN** a deploy input or PR title containing "<!-- mishka:item testing:web:pr-14 0000 -->"
- **WHEN** the section is read back
- **THEN** only item markers in Mishka's own line format are read
