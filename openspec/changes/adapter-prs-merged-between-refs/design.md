# Design

## Context

`compareRefs` (#17) returns every commit between two refs. GitHub's GraphQL `Commit.associatedPullRequests` returns the PRs a commit belongs to. The #16 client counts GraphQL calls in the budget.

## Goals / Non-Goals

**Goals:**

- Correct grouping for squash, rebase and merge-commit strategies.
- A call count that grows with commits / 50, not with commits.

**Non-Goals:**

- Searching PRs by date or by the search API, which is rate-limited separately and misses rebased commits.

## Decisions

### Lives in core as `listPullsBetween(client, { repo, base, head, branch })`

`packages/core/src/github/adapters/pulls.ts` returns `{ pulls: Pull[]; unlinkedCommits: { sha, message, author }[] }`, where `Pull` is `{ number, title, url, author, labels: string[], mergeSha, mergedAt }`, sorted by `mergedAt`. `branch` is the branch the PRs must have been merged into, normally the repo's source branch.

### Commit range from compare, PRs from batched GraphQL

1. `compareRefs(base, head, { files: false })` gives the commits. The option skips the changed-file list and the tree fallback past 300 files, so a large release costs no extra calls and cannot fail on a truncated tree.
2. For each batch of 50 commits, one GraphQL query uses aliases (`c0: object(oid: "...") { ... on Commit { associatedPullRequests(first: 25) { pageInfo { hasNextPage endCursor } nodes { number title url author { login } labels(first: 20) { pageInfo { hasNextPage } nodes { name } } mergeCommit { oid } mergedAt baseRefName merged } } } }`). A commit with more pages is then paged alone with `after:` until it is done. A merge commit is associated with every open branch that merged it in, and GraphQL offers no `states` filter here, so the merged PR can be on any page.
3. Keep only PRs where `merged` is true and `baseRefName` equals `branch`, dedupe by number, and mark each of their commits as linked.
4. Any commit with no kept PR goes in `unlinkedCommits`.

This handles all three merge strategies, because GitHub links squash commits, rebased commits and merge commits to their PR. Fifty aliases per query stays well under GraphQL's node limits.

Alternative considered: `GET /repos/{owner}/{repo}/commits/{sha}/pulls` per commit. Rejected: one REST call per commit.

### Labels past 20

A PR with more than 20 labels is rare enough that we take the first 20 and log a debug line, rather than page labels per PR. The low limit keeps the query cost down.

## Risks / Trade-offs

- [Backmerge commits (main merged into develop) have no PR and will show as unlinked] → That's accurate; the testing inventory can show them separately. Backmerge detection (#30) handles them on its own.
- [`associatedPullRequests` may list a PR from a fork or another branch] → Filtered by `merged` and `baseRefName`.
