# Proposal

Issue: #59

## Why

Webhooks get missed: the service is down, a delivery fails, or GitHub lags. While a release is open, a scheduled pass has to put the record right on its own.

## What Changes

- Add a scheduler in the App service. It runs on startup and then every `MISHKA_RECONCILE_MINUTES` (60 by default). For every installation, it rebuilds the meta repo index and, for each open release, queues a reconcile task through the same per-release queue the webhooks use.
- The reconcile task runs `refreshRelease` and then `syncDeploys`, as the bot. Both are idempotent, so a current record gets zero writes.
- Ticks never overlap. A failure in one release is logged and doesn't stop the others.
- A tick reconciles at most `MISHKA_RECONCILE_CONCURRENCY` releases at once (4 by default). A failed refresh does not stop that release's sync.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: adds reconcile.

## Out of scope

- Gate re-evaluation. #55 adds it to the reconcile task when it lands.
- A shutdown drain, which belongs to #60.

## Impact

- New `packages/app/src/reconcile.ts`. `createServer` accepts a shared `ReleaseQueue`, and `main.ts` starts the scheduler.
