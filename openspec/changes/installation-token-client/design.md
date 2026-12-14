# Design

## Context

The client asks `AuthStrategy.token()` before every request (#16). `anonymousAuth` exists for unauthenticated calls. `mishka app create` (#51) writes `MISHKA_APP_ID`, `MISHKA_PRIVATE_KEY` and `MISHKA_WEBHOOK_SECRET` to `.env`.

## Goals / Non-Goals

**Goals:**

- The core is unchanged: commands take a client, and an App-mode client acts as the bot.

**Non-Goals:**

- See proposal.

## Decisions

### JWT

`appJwt({ appId, privateKey, now })` signs RS256 with `node:crypto` (`createSign('RSA-SHA256')`), with `iat = now - 60s` (for clock drift), `exp = now + 9min` and `iss = appId`. The private key accepts the PEM with escaped `\n`, as `.env` stores it.

### `appInstallationAuth({ appId, privateKey, installationId, fetch?, now? })`

- `token()` returns the cached installation token while it has more than 5 minutes left. Otherwise it calls `POST /app/installations/{id}/access_tokens` with the JWT, through a client using a JWT strategy, and caches `{ token, expiresAt }`. Concurrent calls share one in-flight fetch.
- `invalidate()` drops the cache.

`AuthStrategy` gains an optional `invalidate?(): void`. The client's request hook retries a request once after a 401 when the strategy has `invalidate`. Self-managed tokens have no `invalidate`, so their behaviour is unchanged.

### Helpers, in `github/app-auth.ts`

- `installationForRepo(jwtClient, repo)`: `GET /repos/{o}/{r}/installation`, returning the ID.
- `appBotLogin(jwtClient)`: `GET /app`, returning `<slug>[bot]`.
- `appClientFromEnv(env, { repo })` builds the client from the three env values and the repo's installation. The server (#53) and the CLI's App mode use it.

No secret (key, JWT or token) appears in an error or a log. Errors name the App ID and installation only.

## Risks / Trade-offs

- [Clock skew] → The backdated `iat` covers it. A 401 from the token exchange is reported as "check the server clock and the App's private key".
