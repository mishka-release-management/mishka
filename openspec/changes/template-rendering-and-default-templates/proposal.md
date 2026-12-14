# Proposal

Issue: #28

## Why

The release issue and its three sub-issues (Prechecks, Deploy, Testing) are what people read and tick through. Their text should come from templates, not string building scattered across commands, so every command renders the same way and teams can override the wording later. The templates must be logic-less, because overridden templates will come from config that Mishka doesn't control.

## What Changes

- Render issue content with Mustache, a logic-less template language.
- Add default templates for the release parent issue and the Prechecks, Deploy and Testing sub-issues, each split into Mishka-owned sections with IDs, so `refresh` can rewrite one section through #27's section markers.
- Define the view model each template takes, so the builders that come later (prechecks #29–#33, testing inventory #35, deploy checklist #36) produce data, not markdown.
- Snapshot the default templates' output for fixture data with three repos.

## Capabilities

### New Capabilities

None. `rendering` is introduced by `section-marker-parser-and-writer` (#27).

### Modified Capabilities

- `rendering`: adds templates.

## Out of scope

- Building the data: prechecks (#29–#33), testing inventory (#35), deploy steps (#36).
- Item markers and checkbox state (#38).
- Overriding templates from config. The MVP spec lists overridable templates after the MVP; this change keeps the door open by making templates plain strings with a typed view.
- Creating the issues (#37).

## Impact

- New `packages/core/src/render/templates/` (one module per template) and `packages/core/src/render/render.ts`, exported from `@mishka/core`.
- New runtime dependency `mustache` and dev dependency `@types/mustache` in `@mishka/core`.
