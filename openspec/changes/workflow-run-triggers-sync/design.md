# Design

## Context

- **#53 registry.** `on(event, action, { keyOf(event, payload, client, signal) => Promise<string[]>, handle({ payload, deliveryId, client, key, signal }) })`, with queue keys `<metaRepo>#<issue>`.
- **#73 index.** `createMetaRepoIndex` and `releasesForRepo` return `{ metaRepo, config, release }` with config up to 10 minutes old.
- **#43 sync.** `syncDeploys(client, config, release, { at, actor?, bot, ... })` is idempotent.
- **#52 bot login.** `appBotLogin(jwtClient)` gives `<slug>[bot]`.

## Goals / Non-Goals

**Goals:**

- One runtime every handler shares, so lookups, fresh config and the bot login aren't written five times.

**Non-Goals:**

- See proposal.

## Decisions

### Runtime, in `packages/app/src/runtime.ts`

`createRuntime({ clientFor, jwtClient, logger, now })` holds:

- **One index per installation.** It's created lazily, with `invalidate(installationId)`.
- **`botLogin()`.** Resolved once and cached.
- **`releasesFor(installationId, serviceRepo)`.** Returns `{ metaRepo, release }` keys from the index, through `releasesForRepo`.
- **`load(client, key)`.** Re-reads the meta repo's config and finds the release issue by the key's number with `findOpenRelease`. It returns `{ config, release }`, or `null` when that release is no longer open. Handlers call it inside `handle`, so writes always use fresh config (as the #73 review asked).
- **`keyFor(metaRepo, issueNumber)`.** Builds the queue key. `parseKey(key)` reverses it.

Automated handlers act as the bot: `actor` is undefined, and `bot` is the bot login. Events then carry the bot as author, and core's owner checks don't apply. Human-triggered commands (#54) pass the commenter.

### Handler, in `handlers/workflow-run.ts`

**`keyOf`** returns `[]` unless all of these hold:
- the action is `completed`,
- `payload.repository.full_name` is a repo in some open release (from `releasesFor`),
- the run's `path` (`.github/workflows/<file>`) matches that repo's `deploy.workflow` in the release's config.

When they hold, it returns one key per matching release.

**`handle`** calls `load`, then `syncDeploys(client, config, release, { at: now(), bot, signal })` for the whole release. Sync is idempotent and cheap, so it isn't limited to one repo. A `null` load is logged and skipped.

### main.ts

Build the runtime from the env and register `workflow_run` / `completed`.

## Risks / Trade-offs

- [The index's config can be stale, so keyOf may miss a just-added deploy workflow] → The hourly reconcile (#59) catches it, and the index refreshes within 10 minutes.
