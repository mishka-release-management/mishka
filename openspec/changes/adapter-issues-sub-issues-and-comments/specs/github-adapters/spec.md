# Spec Delta

## ADDED Requirements

### Requirement: Issues

The issues adapter SHALL create issues and sub-issues, update bodies only when the caller's read is current, and post comments.

#### Scenario: Create an issue with sub-issues
- **WHEN** I create a parent issue and three sub-issues in demo-meta
- **THEN** each sub-issue is linked to the parent

#### Scenario: Update body with a guard
- **GIVEN** I read issue 42 with updated_at T1
- **AND** someone edits issue 42 afterwards
- **WHEN** I update the body with guard T1
- **THEN** the update is refused with a conflict error

#### Scenario: Update body with a current guard
- **GIVEN** I read issue 42 with updated_at T1
- **AND** nobody has edited issue 42 since
- **WHEN** I update the body with guard T1
- **THEN** the body is updated and the new updated_at is returned

#### Scenario: Unchanged body is not written
- **GIVEN** issue 42's body equals the new body
- **WHEN** I update the body
- **THEN** no write is made

#### Scenario: Post and list comments
- **WHEN** I post a comment on issue 42
- **THEN** listing comments on issue 42 returns it with its author and body

#### Scenario: List more than 100 comments
- **GIVEN** issue 42 has 140 comments
- **WHEN** I list its comments
- **THEN** all 140 are returned, oldest first

#### Scenario: Comments cannot be edited
- **WHEN** a caller looks for a way to edit or delete a comment through the adapter
- **THEN** the adapter offers none
