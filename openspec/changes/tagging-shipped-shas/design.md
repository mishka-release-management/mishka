# Design

## Context

Already in develop: `findOpenRelease` (#49); trusted `readIssueEvents` and `requireOwner` (#112); `updateIssueGuarded` (#41); `writeManifest`/`serializeManifest` (#25); `rerenderSection` (#38); `renderSections`/`sectionOrder` for the release, deploy and other layouts (#28); `buildDeployView` with `locked` environments (#36, #45); `getBranchHead` and `mishka open` (#37); `createTag` and `listWorkflowRuns` (#19).

`createTag` returns `{ created }`. It's a no-op when the tag already has the same SHA, and throws `TagConflictError` when it has another.

## Goals / Non-Goals

**Goals:**

- Rerunnable: running it twice creates nothing twice and posts nothing twice.

**Non-Goals:**

- See proposal.

## Decisions

### In `release/tags.ts`

- `releaseTagName(config, version, rev?)`: `release.id` with `{version}` replaced, plus `-rc.<rev>` when `rev` is given.
- `tagShipped(client, config, release, { at, actor })`: for each repo whose manifest status is `changed`, in config order, call `createTag` with the final tag. Collect a `tag.created` `{ repo, tag, sha }` for each tag created and post them in order. A `TagConflictError` stops the run; tags already created keep their events, which are posted before the error is rethrown.
- `tagRevision(client, config, release, manifest, { at, actor })`: does nothing unless `release.rc_tags`. Otherwise it does the same for `-rc.<manifest.rev>`: every repo whose manifest status is `changed` is tagged at its SHA in that revision, including repos the revision didn't move, so `rc.N` names the whole release candidate. A `TagConflictError` here also says to choose a new version, or to delete the stray tag on purpose.

Events are posted with `postComment` and `renderEventComment`, after the tags.

### `mishka open`

A `tag-rc` operation after `post-manifest-revised` calls `tagRevision` for rev 1. It's skipped when `rc_tags` is off. It's idempotent through `createTag`.

## Risks / Trade-offs

- [The "RC tags enabled" scenario spans revisions that refresh (#42) creates] → The test calls `tagRevision` for revs 1 to 3 directly.
