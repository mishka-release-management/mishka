# Spec Delta

## ADDED Requirements

### Requirement: Push refresh

A push to a release source branch SHALL trigger refresh for every open release that includes the repo.

#### Scenario: Push to a release source branch
- **GIVEN** release 1.4.0 is open
- **WHEN** a commit is pushed to demo-api develop
- **THEN** refresh runs for demo-api and posts manifest.revised

#### Scenario: Push to an unrelated branch
- **WHEN** a commit is pushed to demo-api feature/x
- **THEN** nothing runs

#### Scenario: Config change in the meta repo
- **WHEN** a commit that changes mishka.yml is pushed to demo-meta's default branch
- **THEN** the meta repo index is rebuilt before the next event uses it

### Requirement: App hook workspace

In App mode, Mishka SHALL run central hook commands only from a snapshot of the meta repo at the reviewed commit, without the App's secrets in their environment. It SHALL run them only when `MISHKA_APP_HOOKS` is `on`.

#### Scenario: Hook runs from the snapshot
- **GIVEN** mishka.yml on demo-meta's default branch defines precheck "feature-flags"
- **WHEN** refresh runs in App mode
- **THEN** the hook runs from a snapshot of that commit

#### Scenario: Secrets are not passed to hooks
- **WHEN** a hook runs in App mode
- **THEN** its environment has no MISHKA_PRIVATE_KEY or MISHKA_WEBHOOK_SECRET

#### Scenario: Hooks turned off
- **GIVEN** MISHKA_APP_HOOKS is "off"
- **WHEN** refresh runs in App mode
- **THEN** each command hook is a manual item saying to run it locally

#### Scenario: Hooks are off by default
- **GIVEN** MISHKA_APP_HOOKS is unset or empty
- **WHEN** refresh runs in App mode
- **THEN** each command hook is a manual item saying to run it locally
