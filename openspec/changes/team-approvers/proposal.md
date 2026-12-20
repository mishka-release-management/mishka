# Proposal

Issue: #113

## Why

`mishka.yml` approvers can name a team, such as `@acme/release-managers`. The #44 gate model matches only user logins, so a team approver never signs off today.

## What Changes

- A sign-off from a member of a listed team counts.
- Team membership is read through the GitHub API and cached per evaluation.
- `mishka doctor` reports when a team approver is configured and the token can't read org membership.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `gates`: team approvers
- `cli`: doctor reports the team permission

## Out of scope

- Nested team inheritance beyond what GitHub's membership endpoint already returns.
- Teams as release owners.

## Impact

- `gates/evaluate.ts`, a teams call in the users adapter, `github/permissions.ts`, `cli/commands/doctor.ts`, and tests.
