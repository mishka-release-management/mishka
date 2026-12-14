# Proposal

Issue: #53

## Why

The App's service receives GitHub webhooks. It has to accept only GitHub's own deliveries, survive redeliveries, and never run two handlers on the same release at once, because every handler rewrites the same issue.

## What Changes

- Add the App's HTTP server in `packages/app`, with `POST /webhooks` and `GET /healthz`.
- Verify `X-Hub-Signature-256` against the webhook secret over the raw body, in constant time. Reject with 401 and run nothing.
- Remember recent delivery IDs in memory, so a duplicate is acknowledged with 200 and ignored.
- Route each verified event to a handler registry, keyed by event name and action. Run handlers for the same release one at a time, through a per-release queue. Different releases run in parallel.
- Acknowledge GitHub quickly (202) and run handlers after responding. Errors are logged with the delivery ID.

## Capabilities

### New Capabilities

- `app-webhooks`: how the App receives and schedules webhook deliveries.

### Modified Capabilities

None.

## Out of scope

- The handlers themselves (#54–#58), the container and App-mode doctor (#60), and discovering meta repos (#73).

## Impact

- New `packages/app/src/server.ts`, `verify.ts`, `deliveries.ts`, `queue.ts` and `registry.ts`, plus a `mishka-app` start script. It uses `node:http` and `node:crypto`, with no new dependency.
