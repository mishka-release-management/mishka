# Proposal

Issue: #124

## Why

Pull request and commit titles are written into Mishka-owned sections. The current escape encodes `& < > |` and neutralises `@`, but not `[ ] ! \` * _ #`. So a title can add links, images, emphasis, code or issue references to the release record.

## What Changes

- Make the renderer's escape for GitHub-sourced text cover all inline markdown. Text still reads the same, but nothing in it is interpreted.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `rendering`: inline markdown in GitHub-sourced text is escaped.

## Out of scope

- Text Mishka writes itself, and fields that are meant to be links (PR URLs Mishka builds).

## Impact

- The escape helper in `packages/core/src/render/` and its tests. Fixtures whose titles contain these characters change.
