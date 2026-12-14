# Spec Delta

## Purpose

Defines how Mishka's release commands change the release record in GitHub: safely against concurrent edits by people, and with every change recorded.

## ADDED Requirements

### Requirement: Concurrent edits

Mishka SHALL never overwrite an issue edit made after its last read.

#### Scenario: Person edits during a refresh
- **GIVEN** refresh read the issue at updated_at T1
- **AND** a person ticks a box at T2 before refresh writes
- **WHEN** refresh writes with guard T1
- **THEN** the write is refused
- **AND** refresh re-reads, re-merges and writes once more
- **AND** the person's tick is preserved

#### Scenario: Repeated conflict
- **GIVEN** the retry also conflicts
- **WHEN** refresh finishes
- **THEN** it exits with code 2 and reports which issue conflicted

#### Scenario: Events wait for the write
- **GIVEN** a change that produces a checklist.changed event
- **AND** the first write is refused and the retry succeeds
- **WHEN** the change completes
- **THEN** the event is posted exactly once, after the body is written
