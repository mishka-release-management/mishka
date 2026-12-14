# Design

## Context

- `compareRefs` (#17), which takes `{ files: false }`.
- `backmerge.required` is `{ repo, commits }`.
- The release layout's sections (#28) and `rerenderSection` (#38).
- `updateIssueGuarded` (#41) and trusted events (#112).
- The manifest holds the final SHA for each repo.

## Goals / Non-Goals

**Goals:**

- Rerunnable with no duplicates, since `close` may be resumed.

**Non-Goals:**

- See proposal.

## Decisions

### `postReleaseBackmerge(client, config, release, { at, actor })`, in `release/post-release.ts`

1. For each repo in the manifest, find what `source` lacks, with `compareRefs`:
   - **On the target**, for changed and unchanged repos alike: base `source`, head `target`, `{ files: false }`. A hotfix made directly on the target shows here. Manifest SHAs are source-branch heads, so comparing the SHA alone would miss it. When there are commits, compare again with files; with no files they are only merge commits and don't count (the rule of the backmerge precheck, #30).
   - **Lost by the source**, for changed repos only: base `source`, head the manifest SHA, `{ files: false }`. This catches a source branch that no longer contains what shipped.
2. If no repo lacks anything, return without any writes.
3. Otherwise, through `updateIssueGuarded` on the release issue, write the `release:backmerge` section with `rerenderSection`. It's placed after the gates sections and has one manual item per repo, however many of the two checks found something. Its commits are the union of both, each named once.
   - ID `backmerge:<repo>`.
   - Text "Post-release backmerge for <repo>: merge <target> into <source> (N commits)", followed by "; shipped `<sha7>` is not on <source>" when the source lost the SHA.
   - Fact: the sorted missing SHAs.

   The events are one `backmerge.required { repo, commits }` per such repo, skipped when a trusted event with the same repo and commits already exists (an identical one from `open` counts; the item is still added). An event names at most the newest 1,000 commits, so that its comment can be posted.

The function also takes `bot`, the App's bot login, to trust its events. It throws if the manifest changed while it was comparing.

`ReleaseView` gains an optional `backmerge: { items: (CheckboxItem & { text: string })[] }`, and the release template renders the section only when it's present.

## Risks / Trade-offs

- [Squash backmerges still show as missing] → The item is manual, so it can be ticked once someone has checked.
