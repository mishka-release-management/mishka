# Spec Delta

## MODIFIED Requirements

### Requirement: Required permissions in token mode

In token mode, Mishka SHALL require Issues write and Contents read on the meta repo, and Contents write, Pull requests read, Actions read and Deployments read on each service repo.

#### Scenario: Service repo without tag access
- **GIVEN** my token can read but not write contents in acme/api
- **WHEN** I run "mishka doctor"
- **THEN** it reports "Contents: write" missing for acme/api

#### Scenario: Service repo without deployments access
- **GIVEN** my token cannot read deployments in acme/api
- **WHEN** I run "mishka doctor"
- **THEN** it reports "Deployments: read" missing for acme/api
