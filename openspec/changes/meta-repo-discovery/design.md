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

- `metaRepos()` lists `GET /installation/repositories` (paginated, neither archived nor disabled). For each repo it reads only the root `mishka.yml` of the default branch, through `createGitHubConfigReader`, and parses it with `parseCentralConfig`. That file holds the membership, so a bad or invisible service repo can't hide its meta repo, and a rebuild costs one read per installed repo.
  - A 404 means the repo isn't a meta repo.
  - An invalid config, or a 403 or 451 on the repo, is logged and that repo is left out. It doesn't hide the other meta repos.
  - A failure of the listing call, a network or 5xx error, or a rate limit fails the call, and nothing is cached. A rate limit also arrives as 403 or 429, so it is told apart by `GitHubApiError.rateLimit`: set for `x-ratelimit-remaining: 0`, a "secondary rate" message, or a `retry-after` header. A 429 is never taken as a refusal of one repo.

  The result `{ repo, config }[]`, with the central config, is cached for `ttlMs`. Concurrent callers share one rebuild.
- `invalidate()` forces a rebuild. #56 calls it on a push that touches `mishka.yml` in a meta repo, and on `installation_repositories` events.
- `metaReposListing(serviceRepo)` returns the meta repos whose config lists `serviceRepo` (`owner/name`, case-insensitive).

### `releasesForRepo(client, index, serviceRepo)`

For each meta repo listing it, call `findOpenRelease`, then, if one is open, load the full config with `loadConfig`, which reads the service repos' `.mishka.yml` files. "None open" is skipped. These are logged and skip that meta repo: more than one open release (a handler can't choose), a damaged manifest, a config that doesn't load, and a 403, 404, 410 or 451. Rate limits, network and 5xx errors fail the call. The result is `{ metaRepo, config, release }[]`, with the full config, and the queue key for each is `<metaRepo>#<issue>` (#53).

### CLI

No change. A test runs `status` in a clone whose origin is `acme/team-x-ship-train` and checks that the meta repo is that one.

## Risks / Trade-offs

- [One config read per installed repo on each rebuild] → Cached for 10 minutes, and invalidated on the events that change it.
