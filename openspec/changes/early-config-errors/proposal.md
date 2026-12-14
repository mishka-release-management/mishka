# Proposal

Issue: #156

## Why

From the #108 review: two gates with the same ID in one environment (for example, two sign-off gates without an `id`) pass validation, then throw when the gates are read. And `mishka init` accepts a name that isn't ID-safe at its prompt, and fails only later.

## What Changes

- Validation rejects two gates with the same effective ID in one environment, naming the duplicate and suggesting an explicit `id`.
- `mishka init` checks repo and environment names against the ID-safe rule (#108) at the prompt and asks again.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `config`: unique gate IDs
- `cli`: init validates names

## Out of scope

- Uniqueness across environments; gate IDs are scoped to their environment.

## Impact

- `config/validate.ts` (or a schema refinement), `cli/prompts.ts` and `cli/commands/init.ts`, and tests.
