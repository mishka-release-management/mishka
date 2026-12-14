# Design

## Context

#18's `listPullsBetween(client, { repo, base, head, branch })` returns PRs merged into `branch` that contain commits in `base..head`, oldest first, each with number, title, url, author (or null), labels (first 20), merge SHA and mergedAt, plus `unlinkedCommits`. `release.id` defaults to `rel/{version}`. `testing.include_labels` and `testing.exclude_labels` are optional. `TestingView` (#28) has per repo `{ name, note?, prs: { number, title, author, url, id, fact }[] }`.

## Goals / Non-Goals

**Goals:**

- One builder that `open` and `refresh` share.

**Non-Goals:**

- See proposal.

## Decisions

### Latest release tag, in `github/adapters/tags.ts`

`latestReleaseTag(client, { repo, pattern, before }): Promise<{ tag: string; sha: string } | null>`. The literal text before `{version}` in `pattern` is the prefix, and the text after it is the suffix. The function lists `GET /repos/{r}/git/matching-refs/tags/<prefix>` (paginated), keeps the tags whose middle part is a valid semver version without a prerelease (unless `release.rc_tags`), excludes versions `>= before`, and returns the highest. Annotated tags are peeled to their commit. The semver comparison is a small local function (major, minor, patch numbers), so no dependency is added.

### Recent PRs, in `github/adapters/pulls.ts`

`listPullsMergedSince(client, { repo, branch, since }): Promise<Pull[]>` pages `GET /repos/{r}/pulls?state=closed&base=<branch>&sort=updated&direction=desc` until a page's oldest `updated_at` is before `since`. It keeps the merged PRs with `merged_at >= since`, oldest merge first, with labels capped at 20 as in `Pull`.

### The builder, in `testing/inventory.ts`

`buildTestingInventory(client, config, manifest, { version, now }): Promise<TestingView>`, with one section per repo in config order:

- Status `unchanged`: note "No changes in this release", no PRs, no calls.
- Otherwise look up `latestReleaseTag` (pattern `release.id`, before `version`). If found, `listPullsBetween` with `base` the tag, `head` the manifest SHA and `branch` the repo's `source`. If not, `listPullsMergedSince` with `since = now - 30 days` and the note "No previous release tag was found; listing pull requests merged in the last 30 days".
- Filter: when `include_labels` is set, keep PRs with at least one of them. Drop PRs with any `exclude_labels`. Label comparison is case-insensitive.
- Each PR becomes `{ number, title, author: author ?? "ghost", url, id: "testing:<repo>:<number>", fact: mergeSha ?? String(number) }`.
- If `unlinkedCommits` is non-empty, add to the note: "N commits are not in any pull request: `abc1234`, …" (at most 10).

## Risks / Trade-offs

- [30-day fallback paging on a busy repo] → It stops at the first page older than the cutoff.
- [A PR with more than 20 labels might miss a filter label] → It's rare, and `Pull` already documents the cap.
