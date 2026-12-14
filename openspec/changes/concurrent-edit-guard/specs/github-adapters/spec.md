# Spec Delta

## ADDED Requirements

### Requirement: Body guard checks the text

`updateIssueBody` SHALL refuse a write when the issue's body differs from the body the caller read, and SHALL NOT refuse it only because `updated_at` moved while the body stayed the same.

#### Scenario: A comment arrives between read and write
- **GIVEN** a caller read the issue body at updated_at T1
- **AND** someone comments on the issue, moving updated_at to T2
- **WHEN** the caller writes with guard T1 and the body it read
- **THEN** the write goes through

#### Scenario: A tick in the same second
- **GIVEN** a caller read the issue body at updated_at T1
- **AND** a person ticks a box and updated_at is still T1
- **WHEN** the caller writes with guard T1 and the body it read
- **THEN** the write is refused with a conflict error
