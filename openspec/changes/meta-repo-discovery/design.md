# Design

## Context

- `createGitHubConfigReader` and `loadConfig` (#15) read `mishka.yml` and the service repos' `.mishka.yml` through a client.
- `findOpenRelease` (#49) finds a meta repo's open release, and fails when there's more than one.
- `appClientFromEnv` (#52) gives an installation client.
- The CLI finds the meta repo from `origin` (`requireMetaRepo`).

## Goals / Non-Goals

**Goals:**

- Names never matter. Only the root `mishka.yml` does.

**Non-Goals:**

- See proposal.

## Decisions

### `MetaRepoIndex`, in `core/src/app/meta-repos.ts`

`createMetaRepoIndex(client, { ttlMs = 10 min, now, logger })`:

- `metaRepos()` lists `GET /installation/repositories` (paginated, neither archived nor disabled). For each repo, `loadConfig` reads `mishka.yml` at the root of the default branch through `createGitHubConfigReader`.
  - A 404 means the repo isn't a meta repo.
  - An invalid config is logged with the repo and left out of the index. It doesn't hide the other meta repos.

  - Any other failure (rate limit, 5xx, network) fails the call, and nothing is cached.

  The result `{ repo, config }[]` is cached for `ttlMs`. Concurrent callers share one rebuild.
- `invalidate()` forces a rebuild. #56 calls it on a push that touches `mishka.yml` in a meta repo, and on `installation_repositories` events.
- `metaReposListing(serviceRepo)` returns the meta repos whose config lists `serviceRepo` (`owner/name`, case-insensitive).

### `releasesForRepo(client, index, serviceRepo)`

For each meta repo listing it, call `findOpenRelease`. "None open" is skipped. More than one open release is logged and skipped, since a handler can't choose. So is a damaged manifest, and an issue list that answers 404 or 410. Other GitHub errors fail the call. The result is `{ metaRepo, config, release }[]`, and the queue key for each is `<metaRepo>#<issue>` (#53).

### CLI

No change. A test runs `status` in a clone whose origin is `acme/team-x-ship-train` and checks that the meta repo is that one.

## Risks / Trade-offs

- [One config read per installed repo on each rebuild] → Cached for 10 minutes, and invalidated on the events that change it.
