# Proposal

Issue: #108

## Why

Repo and environment names become parts of section and item IDs (`precheck:<repo>`, `deploy:<env>:<repo>`), which must match `^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$` (#27). The schema accepts any non-empty name, so "my api" passes `mishka validate` and then makes every render throw.

## What Changes

- Repo `name` and environment `name` in `mishka.yml` must match `^[A-Za-z0-9._-]+$`. The error names the field and lists the allowed characters.
- The same rule applies to central precheck IDs and gate IDs, which also become ID parts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `config`: names usable as IDs.

## Out of scope

- Renaming anything in existing releases. Mishka is unreleased.

## Impact

- `config/schema/v1.ts`, the regenerated JSON schemas, and tests.
