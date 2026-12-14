# Proposal

Issue: #36

## Why

Teams deploy in a set order, with some repos going out together. The Deploy sub-issue should spell that order out per environment, link each step to the workflow to run with the right inputs, and say plainly when a repo has nothing to deploy.

## What Changes

- Build the Deploy view (#28's `DeployView`) from the resolved config (#15) and the manifest (#25): one section per environment, steps in `deploy_order`, parallel groups as one step.
- Link each repo to its deploy workflow and show the inputs it should run with, with `{environment}` filled in.
- Show an unchanged repo as "No changes, skipped", with no checkbox.
- Show a repo with no deploy workflow configured as a plain checkbox with a note.

## Capabilities

### New Capabilities

None. `rendering` exists.

### Modified Capabilities

- `rendering`: adds the deploy checklist.

## Out of scope

- Recording deploy runs and ticking boxes from them (`sync`, #43).
- Checkbox state across renders (#38).
- Triggering workflows. Mishka never deploys.

## Impact

- New `packages/core/src/render/deploy-checklist.ts`, exported from `@mishka/core`.
- `DeployView` and the deploy template in `packages/core/src/render/` gain the workflow name and inputs; the deploy snapshot changes.
