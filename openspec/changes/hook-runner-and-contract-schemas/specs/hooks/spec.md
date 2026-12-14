# Spec Delta

## Purpose

Defines command hooks: executables a team provides that Mishka runs with a versioned JSON input and whose single JSON result it reads back as a check.

## ADDED Requirements

### Requirement: Command hooks

Mishka SHALL run command hooks under a versioned JSON contract with timeouts and strict output validation.

#### Scenario: Passing hook
- **GIVEN** a hook that prints {"status":"pass","summary":"3 flags defined"}
- **WHEN** the hook runs for repo "api"
- **THEN** its stdin JSON matches the hook-input schema
- **AND** a precheck.result event records status "pass" and the summary

#### Scenario: Invalid output
- **GIVEN** a hook that prints "ok"
- **WHEN** it runs
- **THEN** the result is "fail" with "invalid hook output" and stderr attached

#### Scenario: Timeout
- **GIVEN** a hook with timeout 5 seconds that sleeps for 10
- **WHEN** it runs
- **THEN** it is stopped after 5 seconds and recorded as "fail" with "timed out"

#### Scenario: Manual status
- **GIVEN** a hook that returns status "manual"
- **WHEN** it runs
- **THEN** an unticked checkbox with its summary is rendered for a person to resolve

#### Scenario: Non-zero exit
- **GIVEN** a hook that prints a valid passing result but exits with code 3
- **WHEN** it runs
- **THEN** the result is "fail" with "exited with code 3" and stderr attached

#### Scenario: Input file
- **GIVEN** a hook that reads the file named in MISHKA_HOOK_INPUT instead of stdin
- **WHEN** it runs
- **THEN** the file holds the same JSON as stdin
- **AND** the file is removed after the hook finishes
