# Spec Delta

## Purpose

Defines the tags Mishka creates for a release and the rule that a tag never moves.

## ADDED Requirements

### Requirement: Release tags

Mishka SHALL tag only the final manifest SHAs of changed repos under the configured namespace and SHALL never move a tag.

#### Scenario: Tag changed repos
- **GIVEN** the final manifest has demo-api at "def456" and demo-worker unchanged
- **WHEN** tags are created for release 1.4.0
- **THEN** demo-api gets tag "rel/1.4.0" on "def456"
- **AND** demo-worker gets no tag
- **AND** a tag.created event is posted per tag

#### Scenario: RC tags enabled
- **GIVEN** rc_tags is true and the manifest reaches rev 3
- **WHEN** revisions are created
- **THEN** tags "rel/1.4.0-rc.1" to "rel/1.4.0-rc.3" exist on each revision's SHAs

#### Scenario: Custom namespace
- **GIVEN** release.id is "release/{version}"
- **WHEN** tags are created for 1.4.0
- **THEN** the tag name is "release/1.4.0"

#### Scenario: Tag already on another SHA
- **GIVEN** tag "rel/1.4.0" exists in demo-api on a different SHA
- **WHEN** tags are created for release 1.4.0
- **THEN** it fails naming both SHAs and no tag is moved
