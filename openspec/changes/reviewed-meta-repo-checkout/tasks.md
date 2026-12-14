# Tasks

## 1. Check

- [x] 1.1 Write `requireReviewedConfig` and call it from every writing command; verify with tests named "Local edits", "Feature branch", "Dry run", "Behind the default branch" and "Override for local testing", using a temp git repo and a fake GitHub

## 2. Wrap-up

- [x] 2.1 Update existing CLI tests that run writing commands from a dirty or non-default checkout, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate reviewed-meta-repo-checkout --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
