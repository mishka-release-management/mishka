# Tasks

## 1. Build

- [x] 1.1 Add signal-aware writes to the client and core operations, and abort on timeout; verify with a test named "Timed-out handler stops writing"
- [x] 1.2 Resolve keys concurrently with per-key arrival order; verify with a test named "Slow key lookup does not block others"

## 2. Wrap-up

- [x] 2.1 Add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate cancel-and-concurrent-keys --strict`; verify all pass

## Workflow follow-up

- Archive after merge.
