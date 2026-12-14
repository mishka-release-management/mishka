# Spec Delta

## ADDED Requirements

### Requirement: App registration

`mishka app create` SHALL register a GitHub App with exactly the permissions and events in the app manifest.

#### Scenario: Create the App
- **WHEN** I run "mishka app create --org mishka-demo"
- **THEN** a browser opens GitHub's App manifest flow with the permissions and events from app-manifest.yml
- **AND** after I confirm, a local .env holds the App ID, private key and webhook secret

#### Scenario: Callback with the wrong state
- **GIVEN** "mishka app create" is waiting for GitHub's callback
- **WHEN** a request arrives with a state that does not match
- **THEN** it is rejected and no code is exchanged

#### Scenario: Existing credentials are kept
- **GIVEN** a .env that already holds MISHKA_APP_ID
- **WHEN** I run "mishka app create" without --force
- **THEN** it exits with code 1 before opening the browser and the .env is unchanged
