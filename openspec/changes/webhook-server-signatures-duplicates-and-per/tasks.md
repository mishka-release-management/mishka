# Tasks

## 1. Intake

- [ ] 1.1 Write `verify.ts` and `deliveries.ts`; verify with unit tests, including the timing-safe length mismatch and LRU expiry
- [ ] 1.2 Write `queue.ts`; verify with tests named "Events for one release arrive together" and "Events for different releases", using deferred promises
- [ ] 1.3 Write `registry.ts`, `server.ts` and `main.ts`; verify with HTTP tests named "Unsigned payload", "Duplicate delivery" and "Oversized body", plus 404, 405 and healthz, against a server on an ephemeral port

## 2. Wrap-up

- [ ] 2.1 Add a changeset for `@mishka/app`, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate webhook-server-signatures-duplicates-and-per --strict`; verify all pass

## Workflow follow-up

- Archive after merge. #54–#58 register handlers.
