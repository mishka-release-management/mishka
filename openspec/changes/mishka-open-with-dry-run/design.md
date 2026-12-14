# Design

## Context

What `open` combines, all already in develop:

- **Config and identity.** `readCentralConfig` and `requireMetaRepo` in the CLI, and `requireOwner` (#112). All self-managed writes go through it.
- **Prechecks.** `runBuiltinPrechecks` and `toPrechecksView` (#29–#32), and `runHook` and `hookEvent` (#33). `runHook` takes an `AbortSignal` and kills the process group.
- **Testing.** `buildTestingInventory` (#35).
- **Rendering.** `renderIssueBody(kind, view)` with the release, prechecks, deploy and testing layouts (#28), `buildDeployView` (#36) and `buildGatesView` (#44).
- **Issues.** `createIssue`, `addSubIssue`, which is idempotent, `listSubIssues`, `postComment`, `updateIssueGuarded` (#41) and `findOpenRelease` (#49).
- **State.** `serializeManifest` (#25), plus `renderEventComment` and `readIssueEvents` with trust (#26, #112).

## Goals / Non-Goals

**Goals:**

- Every write is a named operation that can tell whether it already happened, so `--resume` never duplicates.
- The dry-run plan and the real run come from the same code.

**Non-Goals:**

- See proposal.

## Decisions

### Plan phase, in `release/open.ts` (reads only)

`planRelease(client, config, { version, now }): Promise<ReleasePlan>`:

1. For each repo, `getBranchHead(client, { repo, branch: source })` (a new adapter, `GET /repos/{r}/branches/{b}` giving the commit SHA).
2. `runBuiltinPrechecks` per repo with that SHA. Its `status` becomes the manifest status.
3. Manifest rev 1: `{ v: 1, rev: 1, env: <first environment>, repos }`.
4. `buildTestingInventory` with that manifest.
5. The issue bodies: the release view (`subIssues` empty, gates for the first environment), the deploy view and the testing view. The prechecks body is rendered in the write phase, after the hooks have run.

`ReleasePlan` has the version, release ID, manifest, per-repo built-in results, the bodies and `operations: { name, description }[]`, in order:

1. `create-parent`
2. `post-release-opened`
3. `post-manifest-revised`
4. `run-hook-prechecks`
5. `create-prechecks`
6. `create-deploy`
7. `create-testing`
8. `link-sub-issues`

`--dry-run` prints `{ version, releaseId, manifest, prechecks, testing, operations }` as JSON and exits 0. Hooks don't run in a dry run, since they may have effects. Each repo's hooks are listed as "would run".

### Write phase, in `release/open.ts`

`openRelease(client, config, plan, { resume, signal, runHook })` runs the operations in order. Each one first checks whether it's already done, so that the first run and `--resume` share the code:

- **create-parent:** `findOpenRelease(version)`.
  - If found without `--resume`, throw `ReleaseAlreadyOpenError` (exit 1, with the issue URL).
  - If found with `--resume`, use it, and keep its manifest. A frozen release isn't re-frozen.
  - Otherwise create the issue: title "Release <version>", labels `release` plus `release.issue_labels`, and the release body with the manifest block.
- **post-release-opened / post-manifest-revised:** skip if a trusted event of that type (rev 1) exists, otherwise post it. `manifest.revised` rev 1 has `old_sha: null` and compare URLs.
- **run-hook-prechecks:** for each changed repo's `prechecks` hooks, build the contract input. It includes `release.issue` (the parent number), `stage: "precheck"`, `base` (the target branch's merge base from the comparison), `head` (the frozen SHA) and `changed_files`, and the hook runs with `runHook`. Each outcome becomes a `PrecheckItem`:
  - `check` is `hook:<id>`, where the ID is the hook's label slugified.
  - `fact` is a hash of the summary and details, for manual results.
  - `url` is the first link.

  The built-in and hook items are merged per repo. Events are posted only if no trusted `precheck.result` exists yet: built-in events first, then hook `precheck.result`s with `details`. Built-in results are always taken from the plan.
- **create-prechecks / create-deploy / create-testing:** skip if `listSubIssues(parent)` already has the title, otherwise create it. Titles are "Release <version>: Prechecks", "…: Deploy" and "…: Testing", and the body is `renderIssueBody`. Then `addSubIssue`.
- **link-sub-issues:** use `updateIssueGuarded` to rewrite the parent's summary section with the three numbers. If they're already there, it's a no-op.

When an operation fails, `OpenFailedError { operation, cause }` is thrown. The CLI prints "Failed at <operation>: <message>. Run \"mishka open <version> --resume\" to finish." and exits 2 for a GitHub error, otherwise 1.

### Interrupts

The CLI passes an `AbortSignal` that SIGINT and SIGTERM abort. `runHook` stops the hook's process group, the operation throws, and the CLI exits 130 with the resume hint.

### Events: details and size, in `state/events.ts`

`precheck.result` gains `details: prose.optional()`. For a runner failure (timeout, non-zero exit, invalid output), `hookEvent` sets it to stderr in a fenced block. `renderEventComment` caps its result at 65,000 characters. The header is never cut, because its JSON already limits `details` to 20,000 characters (longer details are cut with "… (cut)" before validation). The visible text is cut with a note if it's still over the cap.

### CLI, in `packages/cli/src/commands/open.ts`

`mishka open <version> [--dry-run] [--resume] [--json]`. It checks that `<version>` is semver, calls `requireOwner` unless it's a dry run, then plans, then writes or prints. `--json` prints `{ issue, subIssues, operations: { name, status: "done" | "skipped" } }`.

## Risks / Trade-offs

- [Resume trusts the earlier manifest even if branches moved] → That's intended. Refresh (#42) records moves as new revisions.
- [Event idempotency by type] → Within one release, each opening event type occurs once.
- [Many calls on a big release] → They're reads plus a fixed number of writes, within the call budget (#16), which reports them.

## As built

- With `--resume`, the plan is built from the open release's manifest, so prechecks, testing inventory and deploy view all describe the frozen SHAs. `openRelease` refuses a plan that no longer matches the issue.
- A precheck event is posted unless a trusted one already says the same (repo, check, status and summary), so a run that stopped between two comments posts only the rest, and a hook that answers differently on a rerun is recorded.
- Once the Prechecks sub-issue exists, hooks are not run again.
- Sub-issues carry the label `release-part` and a hidden `mishka:part-of <parent>` line. One that was created but not linked is found by title and that line, so it is linked instead of made twice, and one left over from an abandoned release is not taken.
- Sub-issue bodies are kept under 60,000 characters: the testing list is cut per repo with "…and N more pull requests; see the compare link", and long precheck summaries are cut. Every checkbox in Prechecks is kept.
- Hook summaries, details and stderr are redacted for tokens before they are posted.
- Each repo's `.mishka.yml` is read from its source branch through the API; `mishka.yml` is read from the current directory.
