# Proposal

Issue: #64

## Why

Mishka needs an experimental install channel that follows `develop` and a stable one that follows `main`. Each should be released by one merge, with provenance, and without a long-lived npm token in the repository.

## What Changes

- **BREAKING (package names):** the packages move from `@mishka/*` to the `@mishka-release` scope: `@mishka-release/core`, `@mishka-release/cli` and `@mishka-release/app`. They are no longer private. The CLI's command stays `mishka`. Nothing was ever published under the old names.
- Each package gets `publishConfig` (public access, provenance) and a `repository` field that matches this repository, which npm trusted publishing checks.
- **`next` channel.** `develop` is in changesets pre mode with the tag `next`. The release workflow runs on `develop` too: it opens a "Version Packages (next)" pull request, and once that merges it publishes `-next.N` versions under the `next` dist-tag and pushes the App image as `:next` and `:<version>`.
- **`latest` channel.** On `main`, the release workflow publishes normal versions under `latest` and pushes the App image as `:latest` and `:<version>`.
- A release guard runs before the changesets step:
  - On `main`, it refuses pre mode, and refuses to publish while `.changeset/pre.json` exists.
  - On `develop`, it refuses to run unless pre mode is on with the tag `next`.
- npm publishing uses trusted publishing (OIDC). No `NPM_TOKEN` secret exists.
- The image is pushed to `ghcr.io/mishka-release-management/mishka-app` with the workflow's own `GITHUB_TOKEN`.
- `docs/release.md` describes both channels, how to promote `develop` to `main`, and the one-time setup.

## Capabilities

### New Capabilities

- `publishing`: how Mishka's packages and App image are released on the `next` and `latest` channels.

### Modified Capabilities

None.

## Out of scope

- Publishing anything from an agent session. The maintainer does the bootstrap publish and the npmjs.com setup.
- Signing or attesting the container image.
- Changes to the App's permissions or hooks.

## Impact

- `packages/*/package.json`, every `@mishka/` import, `tsconfig.json`, `vitest.config.ts`, the `Dockerfile`, existing changesets and `pnpm-lock.yaml` (rename).
- `.changeset/pre.json` (enter pre mode on `develop`) and `.changeset/config.json`.
- `.github/workflows/release.yml`: runs on `main` and `develop`, with a publish job and an image job.
- New `scripts/release-guard.mjs` with tests in `test/release-guard.test.ts`.
- New `docs/release.md`; README and `docs/app.md` point to the install channels.
