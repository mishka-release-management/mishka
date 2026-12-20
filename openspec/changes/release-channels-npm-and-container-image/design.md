# Design

## Context

`release.yml` runs changesets on `main` and only versions. The packages are `private` under `@mishka-release/`, a scope taken on npm. `ci.yml` already builds and smoke-tests the App image. See proposal.md for why.

All of this is repository tooling. No release logic for Mishka's users changes, so nothing moves into `packages/core`.

## Goals / Non-Goals

- Goal: one workflow file for both channels, with the branch picking the channel.
- Goal: the decision "may this run version or publish?" lives in one tested script, not in YAML conditions.
- Non-goal: canary or snapshot releases per pull request.

## Decisions

### Changesets pre mode on develop

`develop` keeps `.changeset/pre.json` with `mode: "pre"` and `tag: "next"`. `changeset version` then makes `x.y.z-next.N` versions, and `changeset publish` uses the `next` dist-tag. Changesets 3 moves each used changeset to `.changeset/pre/`, so promoting to `main` keeps them for the stable changelog.

Alternative: snapshot releases (`changeset version --snapshot`). Rejected: snapshot versions are not ordered and do not build up a changelog.

### Promotion to main

A release branch from `develop` runs `pnpm changeset pre exit` and is merged into `main`. On `main`, select-mode reports a version to make and the workflow opens "Version Packages". `changeset version` in exit mode makes normal versions from `.changeset/pre/` and deletes it and `pre.json`. (Checked locally: `0.1.0-next.1` became `0.1.0` with the full changelog.) Merging that publishes to `latest`. Afterwards `main` is merged back into `develop` and `pnpm changeset pre enter next` is run there.

### Release guard (`scripts/release-guard.mjs`)

A small TypeScript script, run by Node's type stripping, with a pure `checkRelease({ branch, pre, mode })`, where `mode` is the changesets select-mode output, and an `imageTags(branch, version)` helper, tested in `test/release-guard.test.ts`. The workflow calls it with the branch name before the changesets step. Rules:

| Branch | `pre.json` | Mode | Result |
|---|---|---|---|
| develop | missing, or not `pre`/`next` | any | fail: "run changeset pre enter next" |
| develop | `pre`, tag `next` | any | ok |
| main | `pre` | any | fail: "run changeset pre exit" |
| main | `exit` | version | ok (the version PR removes it) |
| main | `exit` | publish | fail: publishing now would ship pre-release versions as `latest` |
| main | missing | any | ok |
| other | any | any | fail |

Alternative: `if:` conditions in YAML. Rejected: untestable, and both branches would repeat them.

### Trusted publishing with pnpm

`changeset publish` calls `pnpm publish`, which converts `workspace:*` ranges and supports npm trusted publishing (OIDC) with automatic provenance. The publish job has `id-token: write`. `setup-node` gets no `registry-url`, so no token is written to `.npmrc` that could override OIDC. Each package sets `publishConfig.access: public` and `publishConfig.provenance: true`, and a `repository` field with `directory`, which npm matches against the workflow's repository.

### Jobs and permissions

The workflow uses the changesets sub-actions, as their README recommends for trusted publishing, so each job holds only what it needs:

- `select` (read only): select-mode and the guard.
- `version` (`contents` and `pull-requests: write`): the "Version Packages" PR.
- `publish` (`contents: write` for tags and releases, `id-token: write`), in the `npm` GitHub environment so the trusted publisher can be tied to it and the maintainer can add protection.
- `image` (`packages: write`), in the `ghcr` GitHub environment.

### Maintainer-only publishing

Both environments require the maintainer as reviewer (self-review allowed, since they merge the version PR themselves) and allow only `develop` and `main` as deployment branches. `scripts/setup-release-environments.sh` sets this with `gh api`, idempotently; the maintainer runs it, because it needs repository admin. The npm trusted publisher names the `npm` environment, so npm rejects an OIDC token from any other job. `workflow_dispatch` lets the maintainer rerun a release and goes through the same environments.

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
