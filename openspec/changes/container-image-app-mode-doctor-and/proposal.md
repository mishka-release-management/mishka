# Proposal

Issue: #60

## Why

Teams should be able to run the App anywhere from one image and three secrets, shut it down without losing work, and check an installation's reach before a release depends on it.

## What Changes

- Add a `Dockerfile` that builds `mishka-app` on Node 24 (Alpine) and runs it as a non-root user, with a health check on `/healthz`. CI builds the image and smoke-tests it on every PR.
- Add graceful shutdown. On SIGTERM or SIGINT the service:
  1. answers new deliveries with 503,
  2. stops reconcile,
  3. waits for the release queues to drain within `MISHKA_SHUTDOWN_SECONDS` (default 25),
  4. closes the server and exits 0.
- Add a per-client limit: at most 16 requests in flight from one address, after which a request gets 429.
- Add `mishka doctor --app`, which checks with the App's credentials that the App is installed on the meta repo and every service repo, and that each installation granted the permissions and events the App needs.
- Add `docs/app.md`, which covers:
  - running the service and its environment variables,
  - enabling the protection rule on each environment,
  - the single-replica rule,
  - hooks being off by default,
  - the `deployment.sha` caveat.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-platform`: adds packaging, shutdown and App-mode doctor.

## Out of scope

- Publishing the image to a registry. That comes with the release work after Blaise approves main.
- The meta repo allow-list (#145).

## Impact

- New `Dockerfile` and `.dockerignore`, a `container` job in `ci.yml`, `packages/app/src/shutdown.ts`, changes to `main.ts` and `server.ts`, the `doctor --app` option with a core `checkAppInstallations`, and `docs/app.md`.
