# Spec Delta

## ADDED Requirements

### Requirement: File at a ref

The adapter SHALL return a file's text at a given ref, or nothing when the file does not exist there.

#### Scenario: Missing file
- **GIVEN** ".env.example" does not exist at the merge base
- **WHEN** it is read at the merge base
- **THEN** the adapter returns null
