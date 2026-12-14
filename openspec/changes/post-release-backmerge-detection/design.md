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

1. For each repo with manifest status `changed`, call `compareRefs` (base `source`, head: the manifest SHA, `{ files: false }`). The SHA is contained in the source branch when `aheadBy` is 0. Otherwise the `commits` are the missing ones.
2. If no repo drifted, return without any writes.
3. Otherwise, through `updateIssueGuarded` on the release issue, write the `release:backmerge` section with `rerenderSection`. It's placed after the gates sections and has one manual item per drifted repo: ID `backmerge:<repo>`, text "Post-release backmerge: merge `<sha7>` (N commits) from <target> into <source>", and the shipped SHA plus the missing SHAs as its fact. The events are one `backmerge.required { repo, commits }` per drifted repo, skipped when a trusted event with the same repo and commits already exists.

`ReleaseView` gains an optional `backmerge: { items: (CheckboxItem & { text: string })[] }`, and the release template renders the section only when it's present.

## Risks / Trade-offs

- [Squash backmerges still show as missing] → The item is manual, so it can be ticked once someone has checked.
