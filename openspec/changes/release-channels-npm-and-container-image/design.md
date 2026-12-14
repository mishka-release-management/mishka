# Design

## Context

`release.yml` runs changesets on `main` and only versions. The packages are `private` under `@mishka/`, a scope taken on npm. `ci.yml` already builds and smoke-tests the App image. See proposal.md for why.

All of this is repository tooling. No release logic for Mishka's users changes, so nothing moves into `packages/core`.

## Goals / Non-Goals

- Goal: one workflow file for both channels, with the branch picking the channel.
- Goal: the decision "may this run version or publish?" lives in one tested script, not in YAML conditions.
- Non-goal: canary or snapshot releases per pull request.

## Decisions

### Changesets pre mode on develop

`develop` keeps `.changeset/pre.json` with `mode: "pre"` and `tag: "next"`. `changeset version` then makes `x.y.z-next.N` versions, and `changeset publish` uses the `next` dist-tag. Changeset files stay in `.changeset/` while in pre mode, so promoting to `main` keeps them.

Alternative: snapshot releases (`changeset version --snapshot`). Rejected: snapshot versions are not ordered and do not build up a changelog.

### Promotion to main

A release branch from `develop` runs `pnpm changeset pre exit` and is merged into `main`. On `main`, the changesets action sees changesets and opens "Version Packages". `changeset version` in exit mode makes normal versions and deletes `pre.json`. Merging that publishes to `latest`. Afterwards `main` is merged back into `develop` and `pnpm changeset pre enter next` is run there.

### Release guard (`scripts/release-guard.mjs`)

A small Node script with a pure `checkRelease({ branch, pre, pendingChangesets })` and an `imageTags(branch, version)` helper, tested in `test/release-guard.test.ts`. The workflow calls it with the branch name before the changesets step. Rules:

| Branch | `pre.json` | Pending changesets | Result |
|---|---|---|---|
| develop | missing, or not `pre`/`next` | any | fail: "run changeset pre enter next" |
| develop | `pre`, tag `next` | any | ok |
| main | `pre` | any | fail: "run changeset pre exit" |
| main | `exit` | yes | ok (the version PR removes it) |
| main | `exit` | no | fail: publishing now would ship pre-release versions as `latest` |
| main | missing | any | ok |
| other | any | any | fail |

Alternative: `if:` conditions in YAML. Rejected: untestable, and both branches would repeat them.

### Trusted publishing with pnpm

`changeset publish` calls `pnpm publish`, which converts `workspace:*` ranges and supports npm trusted publishing (OIDC) with automatic provenance. The publish job has `id-token: write`. `setup-node` gets no `registry-url`, so no token is written to `.npmrc` that could override OIDC. Each package sets `publishConfig.access: public` and `publishConfig.provenance: true`, and a `repository` field with `directory`, which npm matches against the workflow's repository.

### Image job

A separate job with `packages: write` runs only when the changesets step published `@mishka-release/app`. It logs in to GHCR with `GITHUB_TOKEN`, builds the root `Dockerfile` and pushes the tags from `imageTags`: `next` and the version on `develop`, `latest` and the version on `main`. Keeping it separate keeps `packages: write` away from the npm job. It uses the `docker` CLI on the runner, so no new action needs pinning.

## Risks / Trade-offs

- [Trusted publishing can't create a package] → `docs/release.md` has a one-time manual bootstrap publish of `0.0.0` for each package before the trusted publisher is added.
- [A new trusted publisher expires if nothing publishes within 2 days] → the docs say to add it only just before merging the first "Version Packages (next)" PR.
- [The bootstrap `0.0.0` holds `latest` until main releases] → the docs say to deprecate `0.0.0` once a real version exists.
- [The first GHCR push creates a private package] → the docs say to make it public once.
- [Forgetting `pre enter next` after a main release] → the develop guard fails the workflow with the command to run.

## Migration Plan

Merging into `develop` changes nothing on npm or GHCR: there are pending changesets, so the workflow only opens "Version Packages (next)". The maintainer finishes the one-time setup before merging that PR. Rollback: revert this change; nothing is published until the setup is done.
