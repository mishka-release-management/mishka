# Design

## Context

The MVP spec's reliability rules apply:

- Verify every signature.
- Ignore duplicates by delivery ID.
- Process one release at a time, using an in-memory lock per issue with `updated_at` as the write guard. #41 provides that guard.
- Make every handler idempotent.
- Keep no database.

#52 provides `appClientFromEnv` and `appBotLogin`. `.env` holds `MISHKA_APP_ID`, `MISHKA_PRIVATE_KEY` and `MISHKA_WEBHOOK_SECRET`.

## Goals / Non-Goals

**Goals:**

- The intake is correct on its own, and handlers plug in later.

**Non-Goals:**

- See proposal.

## Decisions

### Server, in `packages/app/src/server.ts`

`createServer({ secret, handlers, logger, now? })` returns a `node:http` server.

- `POST /webhooks` reads the raw body, up to 25 MB (GitHub's maximum); anything larger gets 413.
- It verifies the signature (`verify.ts`: HMAC-SHA256 with `timingSafeEqual` on equal-length buffers, `sha256=` prefix required). Failure gets 401 with no body detail.
- It parses JSON (failure gets 400) and checks the delivery ID (`X-GitHub-Delivery`; missing gets 400).
- A duplicate gets 200 `{ "duplicate": true }`. Otherwise it responds 202 and schedules the handler.
- `GET /healthz` returns 200 `{ ok: true }`.
- Any other path or method gets 404 or 405.

### Deliveries, in `deliveries.ts`

An LRU set of the last 10,000 delivery IDs, each kept for 24 hours. A delivery is marked seen when it's accepted, not when its handler finishes. That way a redelivery during processing is ignored, and a handler's failure is retried by the scheduled reconcile (#59), not by redeliveries. Memory-only, as the spec says: a restart forgets, and idempotent handlers make that safe.

### Queue, in `queue.ts`

`ReleaseQueue.run(key, task)` chains tasks per key on a promise. Tasks with different keys run concurrently. A failed task doesn't block the next. A key is dropped when its chain drains. The key is `<meta repo>#<release issue number>`. A handler resolves it from the payload through `registry.keyOf(event, payload)`; for example, `issue_comment` and `issues` use the issue (or its parent for a sub-issue). Events that map to several releases (a push to a service repo in two trains, #73) enqueue once per key.

### Registry, in `registry.ts`

`HandlerRegistry.on(eventName, action | '*', { keyOf, handle })`. Unregistered events are acknowledged and logged at debug level. Handlers receive `{ payload, deliveryId, client }`, where `client` is created per installation from `payload.installation.id`.

### Start

`packages/app/src/main.ts` reads the env, builds the server with an empty registry (#54–#58 add to it) and listens on `PORT` (default 3000). The app package gets a `bin`, `mishka-app`.

## Risks / Trade-offs

- [More than one replica] → Each replica has its own locks and delivery set. The MVP runs one replica; this is documented for #60.
