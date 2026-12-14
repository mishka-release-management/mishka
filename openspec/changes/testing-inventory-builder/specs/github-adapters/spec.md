# Spec Delta

## ADDED Requirements

### Requirement: Latest release tag

The adapter SHALL return the highest release tag matching the release id pattern, ignoring tags that are not a valid version and the version being released.

#### Scenario: Highest version wins
- **GIVEN** tags "rel/1.2.0", "rel/1.10.0", "rel/1.3.0-rc.1" and "rel/latest"
- **WHEN** the latest release tag before "1.11.0" is looked up with pattern "rel/{version}"
- **THEN** "rel/1.10.0" is returned
