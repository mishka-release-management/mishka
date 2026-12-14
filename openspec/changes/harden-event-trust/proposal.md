# Proposal

Issue: #122

## Why

Trust in audit events is by author (#112). Three gaps remain from the PR 120 review. Anyone with write access to the meta repo can edit an owner's or the bot's comment into a forged event, and it will be believed. The CLI trusts no bot, so `status` and `log` ignore the App's events in repos that run the App. And `mishka init` doesn't write `release.owners`, so a new setup trusts nobody.

## What Changes

- An event comment whose `updated_at` differs from its `created_at` is ignored with a warning, like an untrusted author.
- mishka.yml gets an optional `release.bot` login (a `[bot]` account), which the CLI trusts alongside owners.
- `mishka init` writes `release.owners: [<current user>]`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `audit-events`: edited events are not trusted; configured bot is trusted
- `config`: `release.bot`
- `cli`: init writes owners

## Out of scope

- Signing events or otherwise proving authorship beyond GitHub's author field.
- The App's own trust model (#145).

## Impact

- `state/events.ts` and the trust helpers, `config/schema/v1.ts` and the regenerated schemas, `cli/trust.ts`, `config/scaffold.ts` and `cli/commands/init.ts`, and tests.
