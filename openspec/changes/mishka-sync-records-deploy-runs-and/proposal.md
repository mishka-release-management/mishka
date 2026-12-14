# Proposal

Issue: #43

## Why

The release record should show exactly what deployed, where and when, and say loudly when something outside the manifest deployed.

## What Changes

- Add `mishka sync`. For each repo with a deploy workflow and each unlocked environment, it lists the workflow's runs since the release opened. It records each completed run once as `deploy.run`. A successful run of the manifest SHA ticks that repo's deploy item. A run of a SHA outside the manifest posts a `deploy.mismatch` and marks the item with a warning.
- Add a runs listing by time, not only by SHA.

## Capabilities

### New Capabilities

- `deploy-tracking`: recording deploy runs against the manifest.

### Modified Capabilities

- `github-adapters`: lists a workflow's runs since a time.

## Out of scope

- The `workflow_run` webhook handler (#57) and the protection rule (#58).

## Impact

- New `packages/core/src/release/sync.ts` and `packages/cli/src/commands/sync.ts`.
- `github/adapters/runs.ts`, plus a `warning` on deploy items in `render/deploy-checklist.ts` and the template.
