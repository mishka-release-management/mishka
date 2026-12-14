# Design

## Context

The HandlerRegistry already passes a signal to `keyOf` and has a handler timeout. The ReleaseQueue runs one task at a time per release key.

## Goals / Non-Goals

**Goals:**

- After a timeout, no stale writes.
- A slow lookup delays only deliveries that resolve to the same keys.

**Non-Goals:**

- See proposal.

## Decisions

1. **Signal at the client.** Give the GitHub client a per-call `signal` option and a `withSignal(signal)` wrapper that throws `AbortError` before any non-GET request once aborted. Core operations take `{ signal }` and use the wrapped client, so every write is covered without threading checks through each function.
2. **Registry.** Create an AbortController per handler run and abort it on timeout, before releasing the queue slot.
3. **Keys.** Start `keyOf` for each delivery immediately. Keep a per-delivery sequence number; when keys resolve, enqueue on each key in sequence order relative to earlier deliveries that share a key (a small per-key reorder buffer). Deliveries with disjoint keys never wait on each other.

## Risks / Trade-offs

- [A delivery whose lookup is still running cannot be waited for without delaying every later one, as its releases are not known] → Deliveries whose keys resolve in the same tick are queued per key in arrival order. One that resolves later is queued after those already queued; a handler reads the release from GitHub in its turn, so this only repeats work.

- [Reorder buffer holds a delivery whose earlier sibling's lookup fails] → A failed or timed-out lookup releases its sequence slot.
