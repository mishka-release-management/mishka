# Tasks

## 1. App auth

- [x] 1.1 Write `appJwt`, `appInstallationAuth`, `installationForRepo`, `appBotLogin` and `appClientFromEnv` in `packages/core/src/github/app-auth.ts`; verify with a JWT test that checks the signature against the public key from a generated key pair
- [x] 1.2 Add `invalidate` to `AuthStrategy` and retry-once-on-401 to the client; verify with tests named "Token renewal" and "Revoked token", using an injected clock and fake fetch
- [x] 1.3 Verify with a test named "Act as the bot": a comment posted through an App-mode client, against a recorded fixture, returns the author "mishka[bot]", and the request carries the installation token

## 2. Wrap-up

- [x] 2.1 Export them, add a changeset, and run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate installation-token-client --strict`; verify all pass

## Workflow follow-up

- Archive after merge. Blaise to try it against the real App made with `mishka app create`.
