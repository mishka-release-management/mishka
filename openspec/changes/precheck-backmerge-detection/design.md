# Design

## Context

The built-in precheck engine from #29 (`prechecks/builtin/`): a `BuiltinPrecheck` gets a `PrecheckContext` with the client, the resolved repo, the frozen source `sha` and one `comparison` of the target branch against that SHA (complete files, merge base, commits ahead). It returns items `{ check, label, status, summary, fact?, url? }` and optional extra events. The engine records a `precheck.result` per item, turns a thrown error into a failed item, and gives manual items the ID `precheck:<repo>:<check>`. This change adds one file and one entry to `BUILTIN_PRECHECKS`, in the order commits, backmerge, migrations, env.

The engine's comparison has `behindBy` (target commits missing from the source SHA) but not the commits themselves.

## Goals / Non-Goals

**Goals:**

- Name each missing commit, so the team knows what to merge back.

**Non-Goals:**

- See proposal.

## Decisions

### The check, in `prechecks/builtin/backmerge.ts`

Check `backmerge`, `runsWhenUnchanged: true`, because a hotfix matters even when the repo deploys nothing.

- `comparison.behindBy === 0`: status `pass`, label "Backmerge", summary "Nothing to merge back from <target>". No extra call.
- Otherwise call `compareRefs` with base `sha` and head `repo.target`. Its `commits` are the missing commits, oldest first. Return one item: status `manual`, label "Backmerge required", summary "N commit(s) on <target> missing from <source>: `abc1234` first line of message, …". List at most 10, then "and N more". `fact` is the full SHAs, sorted and joined with commas, so a new hotfix unticks the box. `url` links to that compare.
- Extra event: `backmerge.required` `{ repo: repo.name, commits: [full SHAs, oldest first] }`.

Commit messages are reduced to their first line. They go through the template's escaping, like every other summary.

## Risks / Trade-offs

- [One extra compare call for each repo with drift] → Only when `behindBy` > 0, which is rare.
- [Squash-merged backmerges still show as missing commits] → Git ancestry can't see through a squash. The item is manual, so the team can tick it once they've checked.
