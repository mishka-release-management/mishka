# Design

## Context

Already in develop: `findOpenRelease` (#49); trusted `readIssueEvents` and `requireOwner` (#112); `updateIssueGuarded` (#41); `writeManifest`/`serializeManifest` (#25); `rerenderSection` (#38); `renderSections`/`sectionOrder` for the release, deploy and other layouts (#28); `buildDeployView` with `locked` environments (#36, #45); `getBranchHead` and `mishka open` (#37); `createTag` and `listWorkflowRuns` (#19).

## Goals / Non-Goals

**Goals:**

- Revisions are computed from a fresh read and written once, even when two refreshes race.

**Non-Goals:**

- See proposal.

## Decisions

### `reviseManifest(client, config, release, { at, actor })`, in `release/revise.ts`

1. `updateIssueGuarded` on the release issue. The change parses the manifest from the fresh body, then reads each repo's `source` head with `getBranchHead`, in config order, and compares.
   - If none moved, it returns the body unchanged and no events. The helper then makes no write, as #41 does for an identical body.
   - If some moved, it writes rev N+1. Moved repos get the new SHA and status `changed`, and other repos keep their entries. The function rewrites the `release:repos` section (SHA, status, compare link) through `renderSections`, and returns one `manifest.revised` `{ rev, repos: [{ repo, old_sha, new_sha, compare_url }] }` listing only the moved repos. `compare_url` is `https://github.com/<repo>/compare/<old>...<new>`.
2. The heads are read after the body, not before: heads read earlier could be older than a revision another refresh has since written, and comparing with them would record a move backwards. The change makes reads only, so running it twice is safe.
3. Returns `{ manifest, moved: string[] }`.

Because the change reads the manifest from the body it's given, a retry after a conflict compares against whatever another refresh already wrote. It never posts the same move twice.

A source branch that went backwards (a force-push) still counts as moved. The compare link shows it.

## Risks / Trade-offs

- [Force-pushed branches] → Recorded as a revision like any move. The audit trail shows the old SHA.
