# Spec Delta

## ADDED Requirements

### Requirement: Release end events

The audit trail SHALL record how a release ended, with release.closed listing the tags and release.cancelled holding the reason.

#### Scenario: Closed event
- **WHEN** a release closes with tags "rel/1.4.0" on demo-api
- **THEN** a release.closed event lists that tag with its repo and SHA

#### Scenario: Cancelled event
- **WHEN** a release is cancelled with reason "Blocking bug in payments"
- **THEN** a release.cancelled event holds that reason
