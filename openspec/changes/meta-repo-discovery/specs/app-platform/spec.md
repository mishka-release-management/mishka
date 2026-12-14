# Spec Delta

## ADDED Requirements

### Requirement: Meta repo discovery

Mishka SHALL treat any repository with a root mishka.yml as a meta repo, whatever its name.

#### Scenario: App finds meta repos by file
- **GIVEN** the App is installed on repos "payments-releases", "lending-releases" and "api"
- **AND** only the first two have a mishka.yml at their root
- **WHEN** the App loads its installations
- **THEN** it treats "payments-releases" and "lending-releases" as meta repos
- **AND** it treats "api" only as a possible service repo

#### Scenario: Any name works
- **GIVEN** a repo named "team-x-ship-train" with a root mishka.yml
- **WHEN** the App loads its installations
- **THEN** it is treated as a meta repo

#### Scenario: Service repo in two release trains
- **GIVEN** "api" is listed in both payments-releases and lending-releases
- **WHEN** a push to api's source branch arrives
- **THEN** refresh runs for each open release that lists api

#### Scenario: CLI uses the current repo
- **GIVEN** I run any release command inside a clone of payments-releases
- **THEN** the CLI uses payments-releases as the meta repo without extra flags

#### Scenario: Broken config does not hide others
- **GIVEN** lending-releases has an invalid mishka.yml
- **WHEN** the App loads its installations
- **THEN** payments-releases is still a meta repo and the error for lending-releases is logged
