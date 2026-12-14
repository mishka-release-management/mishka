# Design

## Context

- **Runtime (#57).** Provides `indexFor`, `load`, `botLogin` and `keyFor`.
- **Push handler and hook workspace (#56).** Show how refresh runs as the bot.
- **Queue (#53).** `ReleaseQueue` serialises tasks per key and enforces a deadline.
- **Planning notes on #59.**
  - Build each index at startup and on every tick.
  - A delivery is marked seen when it's accepted, so reconcile is the only retry.
  - Reconcile also covers deploy workflows set by number.

## Goals / Non-Goals

**Goals:**

- A missed event is repaired within one interval, with no state outside GitHub.

**Non-Goals:**

- See proposal.

## Decisions

### Scheduler, in `reconcile.ts`

`startReconcile({ runtime, jwtClient, clientFor, queue, intervalMs, logger })`:

- Runs a tick immediately, then waits `intervalMs` after each tick finishes (`setTimeout`, not `setInterval`), so ticks never overlap.
- Returns `stop()`.

A tick:

1. Lists the App's installations (`GET /app/installations`, paginated).
2. For each installation, calls `runtime.invalidate(id)` and then `indexFor(id)`, which warms the index.
3. For each meta repo, calls `findOpenRelease`. None means skip, and an ambiguous result is logged and skipped.
4. Queues `reconcileRelease` under `keyFor(metaRepo, issue)` and waits for all the tasks.

Errors are logged per installation and per release.

### Task

`reconcileRelease(client, key)` runs `load`, then `refreshRelease` as the bot, with the hook workspace from #56, and then `syncDeploys`. If load returns `null`, it skips. The task runs under the queue's deadline and its signal.

### Wiring

`createServer` takes an optional `queue`. When there isn't one, it keeps its own, so the webhooks and reconcile share one per-release order. `main.ts` builds the queue, passes it to both, and reads `MISHKA_RECONCILE_MINUTES`, a positive integer that defaults to 60. A bad value fails at startup.

## Risks / Trade-offs

- [A large org costs one index rebuild per tick] → Each rebuild is one read per installed repo, once an hour.
