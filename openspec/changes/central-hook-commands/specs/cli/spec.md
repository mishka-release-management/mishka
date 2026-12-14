# Spec Delta

## ADDED Requirements

### Requirement: Commands are visible before they run

`mishka open --dry-run` SHALL list each precheck command with the repos it will run for, and `mishka hook test` SHALL find hooks only in the meta repo's mishka.yml.

#### Scenario: Dry run shows commands
- **WHEN** I run "mishka open --dry-run"
- **THEN** each precheck's command is listed with the repos it will run for

#### Scenario: Hook test in a service repo
- **GIVEN** I am in a service repo with no mishka.yml
- **WHEN** I run "mishka hook test feature-flags"
- **THEN** it exits with code 1 and says hooks are defined in the meta repo's mishka.yml
