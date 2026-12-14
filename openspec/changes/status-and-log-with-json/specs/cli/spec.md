# Spec Delta

## ADDED Requirements

### Requirement: Status and log

`mishka status` and `mishka log` SHALL report release state and events for people and, with `--json`, for programs.

#### Scenario: Human-readable status
- **GIVEN** release 1.4.0 is deploying to prod
- **WHEN** I run "mishka status"
- **THEN** it shows the current environment, manifest rev, open gates and their owners

#### Scenario: JSON output
- **WHEN** I run "mishka status --json"
- **THEN** the output validates against the published status schema

#### Scenario: Event log filter
- **WHEN** I run "mishka log --type gate.waived"
- **THEN** only gate.waived events are listed, oldest first

#### Scenario: No open release
- **GIVEN** the meta repo has no open release issue
- **WHEN** I run "mishka status"
- **THEN** it exits with code 1 and says no release is open
