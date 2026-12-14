# Proposal

Issue: #56

## Why

In App mode, a fix pushed to a release repo's source branch should revise the release on its own, with no one running `mishka refresh`.

## What Changes

- Add a `push` handler. A push to the source branch of a repo in an open release runs `refreshRelease` for each open release that lists the repo, as the bot.
- A push to a meta repo's default branch that touches `mishka.yml` invalidates that installation's meta repo index.
- Add a **hook workspace** for App mode. It's a snapshot of the meta repo at the commit its config was read from, which central hooks (#125) run from, with an environment that holds no App secrets. The App runs hooks only when `MISHKA_APP_HOOKS=on`. Otherwise, which is the default, command hooks come back as manual items that say to run them locally.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: adds push refresh and the hook workspace.

## Out of scope

- Gates (#55), reconcile (#59) and slash commands (#54). They reuse the hook workspace.

## Impact

- New `packages/app/src/handlers/push.ts` and `packages/app/src/workspace.ts`, a `hooks` entry on the runtime, and `main.ts` registration.
