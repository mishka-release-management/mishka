# Design

## Context

#17's `compareRefs(client, { repo, base, head })` returns `aheadBy`, `behindBy`, `mergeBase`, `commits` (oldest first) and `files` (complete, using the tree-diff fallback beyond 300 files). #28's `PrechecksView` has one section per repo with items `{ label, summary, status }`; manual items also carry `id` and `fact` and render as checkboxes. #36's `buildDeployView` already skips repos whose manifest status is `unchanged`. `precheck.result` (#26) is `{ repo, check, status, summary }`. `ResolvedRepo` carries the repo's `hooks` from its `.mishka.yml`.

## Goals / Non-Goals

**Goals:**

- One engine, so the four built-in checks share one comparison, one item shape and one failure rule.
- #30, #31 and #32 can each be built by adding one file and one list entry.

**Non-Goals:**

- See proposal.

## Decisions

### Types, in `prechecks/builtin/check.ts`

```ts
export interface PrecheckContext {
  client: GitHubClient;
  repo: ResolvedRepo;
  /** The frozen source SHA. */
  sha: string;
  /** compareRefs with base = repo.target and head = sha. */
  comparison: Comparison;
}

export interface PrecheckItem {
  /** Stable, e.g. "commits"; part of the item ID and of precheck.result. */
  check: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'manual';
  summary: string;
  /** Required when status is "manual": the fact whose change unticks the box. */
  fact?: string;
  /** https only. */
  url?: string;
}

export interface PrecheckOutput {
  items: PrecheckItem[];
  /** Events beyond precheck.result, such as backmerge.required. */
  events?: AuditEvent[];
}

export interface BuiltinPrecheck {
  check: string;
  /** Whether it runs on a repo with no commits ahead. */
  runsWhenUnchanged: boolean;
  run(context: PrecheckContext): Promise<PrecheckOutput>;
}
```

### The engine, in `prechecks/builtin/run.ts`

`runBuiltinPrechecks(client, repo, sha, checks = BUILTIN_PRECHECKS): Promise<RepoPrechecks>` returns `{ repo: string; status: 'changed' | 'unchanged'; items; events }`.

1. Call `compareRefs` once with base `repo.target` and head `sha`. If it throws, the error propagates, because nothing can be checked.
2. `status` is `unchanged` when `aheadBy` is 0, otherwise `changed`.
3. Run each check in list order, one at a time, skipping those with `runsWhenUnchanged: false` on an unchanged repo. A check that throws yields one item `{ check, label: <check>, status: 'fail', summary: 'Could not run: <message>' }`, and the rest still run.
4. `events` holds, in order, one `precheck.result` `{ repo: repo.name, check, status, summary }` per item, followed by each check's own events.

`toPrechecksView(results: RepoPrechecks[]): PrechecksView` maps the items. Manual items get ID `precheck:<repo>:<check>` and their fact.

`BUILTIN_PRECHECKS` in `prechecks/builtin/index.ts` is the ordered list: commits, then the later checks (backmerge, migrations, env) as they land.

### Commits ahead, in `prechecks/builtin/commits.ts`

Check `commits`, `runsWhenUnchanged: true`, with label "Commits ahead" and status `pass`.

- Ahead: summary "4 commits ahead" ("1 commit ahead" for one). `url` is `https://github.com/<owner/name>/compare/<target>...<sha>`.
- Unchanged: summary "No commits ahead of <target>; nothing to deploy", with no url.

### Links on items

`PrechecksView` items gain `url?: string`. The template renders the label as `[label](url)` when present. The URL is escaped as a URL-only value, as #28 already does for links.

### Deploy checklist exclusion

No change to #36. The "Repo with no changes" test builds a manifest whose status comes from the engine and checks that `buildDeployView` skips the repo.

## Risks / Trade-offs

- [One comparison is shared by all checks] → That's intended: they agree on the merge base and the files, and it saves calls.
- [Checks run one at a time] → They're cheap and few. Running them in order keeps the events in order.
