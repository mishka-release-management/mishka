# Proposal

Issue: #52

## Why

In App mode, every write must come from the App's bot. That way the audit trail and the trusted-author rule (#112) hold, and the core shouldn't change to make it happen.

## What Changes

- Add an `appInstallationAuth` strategy. It signs a short-lived App JWT with the App's private key, exchanges it for an installation token, caches the token, and renews it shortly before it expires or after a 401.
- Add App helpers: finding the installation for a repo, and reading the App's slug, which gives the bot login `<slug>[bot]`.
- Use only `node:crypto` and the existing client. No new dependency.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `app-platform`: adds App authentication.

## Out of scope

- The webhook server (#53) and meta-repo discovery across installations (#73).

## Impact

- New `packages/core/src/github/app-auth.ts`, plus a retry-once-on-401 hook in `github/client.ts` for strategies that can renew.
