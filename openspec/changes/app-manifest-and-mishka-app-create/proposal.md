# Proposal

Issue: #51

## Why

Each organization runs its own Mishka App, so no third party holds its credentials. Registering a GitHub App by hand means ticking six permissions and five events correctly in GitHub's settings, and getting one wrong shows up only when a webhook never arrives. GitHub's App manifest flow lets a tool describe the App and have GitHub create it in one confirmation, handing back the credentials.

## What Changes

- Define the App manifest once in core: name, URLs, the six permissions and five events from the MVP spec, private by default. Generate `app-manifest.yml` at the repo root from it, with a test that it matches.
- Add `mishka app create`. It starts a one-time local callback server, opens the browser on GitHub's manifest flow for an organization (`--org`) or the user's account, and exchanges the returned code for the App's credentials.
- Write the App ID, private key and webhook secret to a local `.env` with owner-only permissions, never overwriting existing values without `--force`.

## Capabilities

### New Capabilities

- `app-platform`: the App's identity, permissions and registration.

### Modified Capabilities

- `cli`: adds `mishka app create`.

## Out of scope

- Installing the App on repos. GitHub shows the install page after creation, and the command prints its link.
- The webhook server and handlers (#53 onward), installation tokens (#52) and the App-mode doctor (#60).
- Hosting. The webhook URL is whatever the team will run the service at; the command asks for it.

## Impact

- New `packages/core/src/app/manifest.ts`, exported from `@mishka/core`, and a generated `app-manifest.yml` at the repo root.
- New `packages/cli/src/commands/app-create.ts`, registered as `app create`.
- No new dependencies: `node:http`, `node:crypto` and the existing client.
