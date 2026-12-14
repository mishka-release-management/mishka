# Spec Delta

## ADDED Requirements

### Requirement: mishka hook test

`mishka hook test` SHALL run a hook locally and validate its output against the hook contract.

#### Scenario: Run with sample input
- **GIVEN** a hook named "check-flags" in .mishka.yml
- **WHEN** I run "mishka hook test check-flags"
- **THEN** the hook runs with generated sample input
- **AND** the output shows the parsed result and whether it matches the schema

#### Scenario: Run with recorded input
- **WHEN** I run "mishka hook test check-flags --input input.json"
- **THEN** the hook receives exactly the contents of input.json

#### Scenario: Invalid hook output
- **GIVEN** a hook that prints "ok"
- **WHEN** I run "mishka hook test" for it
- **THEN** the output says the result does not match the schema and shows stderr
- **AND** it exits with code 1

#### Scenario: Unknown hook
- **WHEN** I run "mishka hook test no-such-hook"
- **THEN** it exits with code 1 and lists the hook names it found

#### Scenario: Recorded input that breaks the contract
- **GIVEN** an input.json without "head"
- **WHEN** I run "mishka hook test check-flags --input input.json"
- **THEN** it exits with code 1 naming the missing field, without running the hook
