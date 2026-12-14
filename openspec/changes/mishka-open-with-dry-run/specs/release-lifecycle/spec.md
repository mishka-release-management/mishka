# Spec Delta

## ADDED Requirements

### Requirement: mishka open

`mishka open` SHALL create the complete release record, SHALL write nothing in dry-run mode, and SHALL resume after a partial failure without duplicates.

#### Scenario: Open a release
- **GIVEN** the demo org in its reset state
- **WHEN** I run "mishka open 1.4.0"
- **THEN** a parent issue "Release 1.4.0" exists in demo-meta with label "release"
- **AND** it has sub-issues "Prechecks", "Deploy" and "Testing"
- **AND** the parent body holds manifest rev 1 with each repo's develop SHA
- **AND** a release.opened event is the first comment

#### Scenario: Dry run writes nothing
- **WHEN** I run "mishka open 1.4.0 --dry-run"
- **THEN** a JSON plan of operations is printed
- **AND** no issue, comment or tag is created

#### Scenario: Release already open
- **GIVEN** an open release issue for 1.4.0
- **WHEN** I run "mishka open 1.4.0"
- **THEN** it exits with code 1 and links the existing issue

#### Scenario: Partial failure
- **GIVEN** creating the "Testing" sub-issue fails
- **WHEN** I run "mishka open 1.4.0"
- **THEN** the output names the failed operation
- **AND** running "mishka open 1.4.0 --resume" completes the remaining steps without duplicates

#### Scenario: Interrupted while a hook runs
- **GIVEN** a precheck hook is running
- **WHEN** I press Ctrl-C
- **THEN** the hook's process group is stopped and the command exits with code 130
- **AND** "mishka open 1.4.0 --resume" finishes the release record

#### Scenario: Manual hook result keeps its tick
- **GIVEN** a precheck hook returns status "manual"
- **WHEN** the Prechecks sub-issue is written
- **THEN** its item is a checkbox with an item marker, so a tick survives a later refresh
