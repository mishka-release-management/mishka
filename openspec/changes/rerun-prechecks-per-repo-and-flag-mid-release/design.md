# Design

## Context

- `reviseManifest` (#39) returns `{ manifest, moved }`.
- `runBuiltinPrechecks` and `toPrechecksView` (#29).
- `open` (#37) runs hooks inside `openRelease` and renders Prechecks sections `precheck:<repo>` and Testing sections `testing:<repo>`.
- `buildTestingInventory` (#35).
- `rerenderSection` (#38) keeps ticks and returns a `checklist.changed` when one is lost.
- `updateIssueGuarded` (#41).
- The trusted `release.opened` event carries the release's open time.

## Goals / Non-Goals

**Goals:**

- Repos that didn't move cost no calls and no changes.

**Non-Goals:**

- See proposal.

## Decisions

### Shared hooks, in `prechecks/run-hooks.ts`

Extract `runRepoHooks(client, repo, { release, manifest, signal, cwd, runHook, at, actor })` from `open.ts`. It returns `{ items, events }`, with the same contract input, item IDs and facts as today. `open` calls it, and its tests don't change.

### `refreshMovedRepos(client, config, release, { manifest, moved, at, actor, signal, cwd })`, in `release/refresh-repos.ts`

For each repo in `moved`, in config order:

1. `runBuiltinPrechecks` with the new SHA, then `runRepoHooks`.
2. On the Prechecks sub-issue, through `updateIssueGuarded`: render this repo's section from `toPrechecksView` and write it with `rerenderSection`. The fact-based markers keep ticks whose facts didn't change. The events are the repo's `precheck.result`s, any `backmerge.required`, and a `checklist.changed` if a tick was lost.
3. Build the testing inventory for this repo only (`buildTestingInventory` with a one-repo config slice). A PR is `midRelease: true` when its `mergedAt` is after the `release.opened` time. On the Testing sub-issue, `rerenderSection` writes the repo's section.

Sub-issues are found by title under the parent, as `promote` does. Repos not in `moved` aren't read or written.

### Testing view

`TestingView` PRs gain `midRelease?: boolean`, and the template appends " — _added mid-release_". The PR's fact doesn't include the flag, so flagging a PR never unticks it.

## Risks / Trade-offs

- [Hooks run again for a moved repo] → That's intended: the code changed.
