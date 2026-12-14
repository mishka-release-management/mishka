# Spec Delta

## ADDED Requirements

### Requirement: Manifest revisions

Mishka SHALL record every change to a release's frozen SHAs as a new manifest revision with an audit event.

#### Scenario: A fix lands on one repo
- **GIVEN** an open release with manifest rev 1
- **AND** a new commit lands on demo-api develop
- **WHEN** refresh runs
- **THEN** the manifest becomes rev 2 with the new demo-api SHA
- **AND** exactly one manifest.revised event names demo-api's old and new SHA with a compare link

#### Scenario: Nothing moved
- **GIVEN** no source branch has moved since rev 1
- **WHEN** refresh runs
- **THEN** the manifest stays at rev 1 and no event is posted

#### Scenario: Unchanged repo gets a fix
- **GIVEN** demo-worker was "unchanged" in rev 1
- **AND** a commit lands on demo-worker develop
- **WHEN** refresh runs
- **THEN** demo-worker is "changed" in rev 2
