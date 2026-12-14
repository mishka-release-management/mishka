# Tasks

## 1. Build

- [ ] 1.1 Ignore edited event comments with a reason on `IgnoredComment`; verify with a test named "Edited event ignored"
- [ ] 1.2 Add `release.bot` and trust it in `trustFrom`; regenerate the schemas; verify with a test named "CLI reads bot events"
- [ ] 1.3 Write `release.owners` from init; verify with a test named "Owners from init"

## 2. Wrap-up

- [ ] 2.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate harden-event-trust --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
