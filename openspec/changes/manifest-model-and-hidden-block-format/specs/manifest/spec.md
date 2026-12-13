# Spec Delta

## Purpose

Defines the release manifest, the one SHA per repo frozen for a release, and the hidden block in the release issue body that stores it.

## ADDED Requirements

### Requirement: Manifest

Mishka SHALL store the release manifest in a hidden issue-body block that round-trips exactly.

#### Scenario: Round trip
- **GIVEN** a manifest with rev 2 and three repos
- **WHEN** it is serialized into an issue body and parsed back
- **THEN** the parsed manifest equals the original

#### Scenario: Size limit
- **GIVEN** a manifest for 50 repos
- **WHEN** it is serialized
- **THEN** the block is under 8,000 characters

#### Scenario: Corrupt block
- **GIVEN** an issue body whose manifest block is not valid JSON
- **WHEN** it is parsed
- **THEN** parsing fails with a "manifest corrupt" error that names the issue

### Requirement: Manifest block placement

Mishka SHALL keep exactly one manifest block in an issue body and SHALL NOT change any text outside it. It SHALL refuse to read or write a body whose manifest block is damaged.

#### Scenario: Replace an existing block
- **GIVEN** an issue body with text above and below a manifest block
- **WHEN** a new revision of the manifest is written into it
- **THEN** the body has one manifest block holding the new revision
- **AND** the text above and below is unchanged

#### Scenario: Body without a manifest
- **GIVEN** an issue body with no manifest block
- **WHEN** it is parsed
- **THEN** no manifest is returned and no error is raised

#### Scenario: Unclosed block
- **GIVEN** an issue body with a manifest block that is not closed
- **WHEN** it is parsed, or a manifest is written into it
- **THEN** it fails with a "manifest corrupt" error that names the issue
- **AND** nothing is written

#### Scenario: Duplicate block
- **GIVEN** an issue body with two manifest blocks
- **WHEN** it is parsed, or a manifest is written into it
- **THEN** it fails with a "manifest corrupt" error that names the issue
- **AND** nothing is written
