# Proposal

Issue: #138

## Why

From the #53 review (PR 135): core operations take no AbortSignal, so a handler that times out keeps running beside the next task for the same release. And `keyOf` resolves keys one delivery at a time to keep arrival order, so a slow lookup (up to 30s) delays every later event, including events for other releases.

## What Changes

- Core operations accept an optional `signal` and check it before each GitHub write.
- The registry aborts a handler's signal when it times out.
- `keyOf` lookups run concurrently; each delivery is enqueued in arrival order per release key once its keys resolve.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-webhooks`: cancellation and concurrent key resolution

## Out of scope

- Cancelling an in-flight HTTP request mid-write; the check is between writes.

## Impact

- The GitHub client wrapper, core release operations, `app/registry.ts` and `app/queue.ts`, and tests.
