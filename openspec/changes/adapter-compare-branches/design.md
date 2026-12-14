# Design

## Context

The #16 client gives `rest`, `graphql`, retries and call counting. GitHub's `GET /repos/{owner}/{repo}/compare/{base}...{head}` is a three-dot comparison: commits and files are measured from the merge base. When paginated, it pages through commits, but it lists changed files only on the first page and at most 300 of them for the whole comparison. There is no flag that says the file list was cut short.

## Goals / Non-Goals

**Goals:**

- A complete answer: every commit ahead and every changed file, however large the release.
- As few calls as possible for the common case.

**Non-Goals:**

- Rename detection beyond what GitHub reports.

## Decisions

### Lives in core as `compareRefs(client, { repo, base, head })`

`packages/core/src/github/adapters/compare.ts` returns:

```ts
{ aheadBy: number; behindBy: number; mergeBase: string;
  commits: { sha: string; message: string; author: string | null }[];
  files: { path: string; status: 'added' | 'modified' | 'removed' | 'renamed'; previousPath?: string }[] }
```

### Commits come from paginating compare

We call compare with `per_page=100` and follow pages until we have `ahead_by` commits. The first page also gives `behind_by`, the merge base and the first 300 files.

### Files fall back to a tree diff past 300

If the first page lists fewer than 300 files, that is the full list. If it lists exactly 300, it may have been cut short, so we diff trees instead: read the merge-base commit's tree and the head commit's tree with `GET /git/trees/{sha}?recursive=1`, and compare paths and blob SHAs. Using the merge base, not the target head, keeps the result the same as compare's three-dot semantics, so files changed only on the target never appear (see "Target has commits the source lacks").

Alternatives considered:

- Listing each commit ahead with `GET /commits/{sha}` and taking the union of files. Rejected: one call per commit, and a file changed then reverted would still appear.
- Cloning the repo. Rejected: Mishka keeps no local state, and the App runs without a disk.

The tree diff can't see renames, so a renamed file shows as one removal and one addition there. That's acceptable for prechecks, which match on paths.

### Errors

A 404 from compare becomes a `GitHubApiError` that names the repo and both refs. If a recursive tree comes back `truncated: true` (over 100,000 entries), we fail with an error that says so, rather than return a partial list.

## Risks / Trade-offs

- [The 300-file signal is inferred, not documented as a flag] → Exactly 300 files triggers the fallback even when it was really 300, which costs two extra calls but is still correct.
- [Huge monorepos can truncate the recursive tree] → We fail loudly; prechecks then fall back to a manual checkbox, per the spec's graceful-degradation principle.
