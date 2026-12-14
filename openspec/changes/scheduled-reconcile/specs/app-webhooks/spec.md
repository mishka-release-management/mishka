# Spec Delta

## ADDED Requirements

### Requirement: Reconcile

While a release is open, a scheduled reconcile SHALL repair anything a missed webhook skipped.

#### Scenario: Missed push
- **GIVEN** the service was down when demo-api received a push
- **WHEN** the hourly reconcile runs
- **THEN** the manifest is revised as if the webhook had arrived

#### Scenario: Nothing missed
- **GIVEN** the record is current
- **WHEN** reconcile runs
- **THEN** it makes zero write calls

#### Scenario: Missed deploy run
- **GIVEN** a deploy.yml run in demo-web finished while the service was down
- **WHEN** reconcile runs
- **THEN** a deploy.run event is posted for it

#### Scenario: Reconcile waits for webhook work
- **GIVEN** a push handler is running for release 1.4.0
- **WHEN** reconcile reaches release 1.4.0
- **THEN** its task runs after the push handler finishes, never at the same time

#### Scenario: Refresh fails
- **GIVEN** the refresh of release 1.4.0 fails
- **WHEN** reconcile runs
- **THEN** the failure is logged and the release's deploy runs are still synced

#### Scenario: Many open releases
- **GIVEN** more releases are open than the concurrency limit, 4 by default
- **WHEN** reconcile runs
- **THEN** no more than the limit are reconciled at once
