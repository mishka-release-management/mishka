# Spec Delta

## ADDED Requirements

### Requirement: App packaging

The App service SHALL start from three secrets, expose a health endpoint and report installation problems through doctor.

#### Scenario: Start with three secrets
- **GIVEN** MISHKA_APP_ID, MISHKA_PRIVATE_KEY and MISHKA_WEBHOOK_SECRET are set
- **WHEN** the container starts
- **THEN** GET /healthz returns 200 within 10 seconds

#### Scenario: Missing secret
- **GIVEN** MISHKA_WEBHOOK_SECRET is unset
- **WHEN** the container starts
- **THEN** it exits with an error naming the missing variable

#### Scenario: Doctor in App mode
- **GIVEN** the App is not installed on demo-worker
- **WHEN** I run "mishka doctor --app"
- **THEN** it reports demo-worker as unreachable by the App

#### Scenario: Graceful shutdown
- **GIVEN** a handler for release 1.4.0 is running
- **WHEN** the container receives SIGTERM
- **THEN** new deliveries get 503, the running handler finishes, and the process exits 0

#### Scenario: Missing permission
- **GIVEN** the App's installation on demo-api has not accepted the deployments permission
- **WHEN** I run "mishka doctor --app"
- **THEN** it reports the missing permission for demo-api and exits with code 1
