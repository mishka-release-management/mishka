# Spec Delta

## Purpose

Defines how the Mishka App service accepts, de-duplicates and schedules GitHub webhook deliveries.

## ADDED Requirements

### Requirement: Webhook intake

The webhook server SHALL reject unsigned payloads, ignore duplicate deliveries, and process events for one release one at a time.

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
