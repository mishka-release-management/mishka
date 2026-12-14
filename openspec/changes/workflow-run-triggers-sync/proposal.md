# Proposal

Issue: #57

## Why

In App mode, deploys should be recorded the moment their workflow run finishes, with no one running `mishka sync`.

## What Changes

- Add the App's shared handler runtime, which the later handlers (#54–#56, #58, #59) reuse. It gives each handler:
  - the installation's meta repo index (#73),
  - the bot login (#52),
  - config loaded fresh from the meta repo,
  - the open releases for a repo.
- Add a `workflow_run.completed` handler. When the run's workflow file is the deploy workflow of a repo in an open release, it runs `syncDeploys` for that release as the bot.
- Register the handler in `main.ts`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: adds the run-sync handler.

## Out of scope

- The other handlers and reconcile (#54–#56, #58, #59).

## Impact

- New `packages/app/src/runtime.ts` and `packages/app/src/handlers/workflow-run.ts`, a change to `main.ts`, and one config option in `syncDeploys` if a per-repo filter is needed.
