# Spec Delta

## Purpose

Defines how the Mishka App service accepts, de-duplicates and schedules GitHub webhook deliveries.

## ADDED Requirements

### Requirement: Webhook intake

The webhook server SHALL reject unsigned payloads, ignore duplicate deliveries, and process events for one release one at a time, in the order they arrived. It SHALL acknowledge a delivery without waiting to learn which releases it concerns, and SHALL bound the time spent finding them and the time each handler runs. A run past its deadline SHALL be aborted and no longer waited for.

#### Scenario: Unsigned payload
- **GIVEN** a request with no valid signature
- **WHEN** it reaches the webhook endpoint
- **THEN** it is rejected with 401 and nothing runs

#### Scenario: Duplicate delivery
- **GIVEN** delivery ID "abc" was already processed
- **WHEN** it arrives again
- **THEN** it is acknowledged and ignored

#### Scenario: Events for one release arrive together
- **GIVEN** two events for release issue 42 arrive within 100 ms
- **WHEN** they are processed
- **THEN** they run one after the other, never at the same time

#### Scenario: Events for different releases
- **GIVEN** events for issues 42 and 57 arrive together
- **WHEN** they are processed
- **THEN** they may run at the same time

#### Scenario: Oversized body
- **GIVEN** a request body larger than 25 MB
- **WHEN** it reaches the webhook endpoint
- **THEN** it is rejected with 413 before the signature is checked

#### Scenario: A later event's releases are found first
- **GIVEN** two events for one release, and the releases of the second are found before those of the first
- **WHEN** they are processed
- **THEN** they run in the order they arrived

#### Scenario: Event for several releases
- **GIVEN** an event that concerns two releases
- **WHEN** it is processed
- **THEN** its handler runs once for each release, in that release's turn

#### Scenario: Event for no release
- **GIVEN** an event that concerns no release
- **WHEN** it arrives
- **THEN** it is acknowledged and no handler runs

#### Scenario: Releases cannot be found
- **GIVEN** finding an event's releases fails or exceeds its deadline
- **WHEN** it is processed
- **THEN** the failure is logged with the delivery ID, that handler does not run, and later events are still processed

#### Scenario: Handler never finishes
- **GIVEN** a handler that does not finish within its deadline
- **WHEN** the deadline passes
- **THEN** its abort signal fires, the timeout is logged, and the next event for that release runs
