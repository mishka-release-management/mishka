# Spec Delta

## ADDED Requirements

### Requirement: Gate re-evaluation

Editing a release issue SHALL re-evaluate its gates, ignoring edits Mishka made itself.

#### Scenario: Last approval ticked
- **GIVEN** the uat sign-off gate needs @blaise
- **WHEN** @blaise ticks the box in the issue
- **THEN** within one minute a gate.passed event is posted

#### Scenario: Edit by the bot itself
- **GIVEN** Mishka edited the issue
- **WHEN** the resulting "issues edited" webhook arrives
- **THEN** no handler runs, avoiding a loop

#### Scenario: Gates still open
- **GIVEN** the uat sign-off gate needs @blaise and @po
- **WHEN** @blaise ticks his box
- **THEN** nothing is written

#### Scenario: Gates already recorded
- **GIVEN** a gate.passed event already exists for uat at the current revision
- **WHEN** someone edits the issue
- **THEN** nothing is written

#### Scenario: Reconcile records a missed tick
- **GIVEN** the edit webhook for the last uat sign-off was missed
- **WHEN** reconcile runs
- **THEN** a gate.passed event is posted
