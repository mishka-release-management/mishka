# Design

## Context

Already in develop: `findOpenRelease` (#49); trusted `readIssueEvents` and `requireOwner` (#112); `updateIssueGuarded` (#41); `writeManifest`/`serializeManifest` (#25); `rerenderSection` (#38); `renderSections`/`sectionOrder` for the release, deploy and other layouts (#28); `buildDeployView` with `locked` environments (#36, #45); `getBranchHead` and `mishka open` (#37); `createTag` and `listWorkflowRuns` (#19).

`WorkflowRun` has `id`, `url`, `status`, `conclusion` and `environment` (from the run's deployments; null when none). `deploy.run` is `{ repo, environment, run_id, run_url, sha, conclusion }` and `deploy.mismatch` is `{ repo, environment, deployed_sha, manifest_sha }`. Deploy items are `deploy:<env>:<repo>`, and their fact is the manifest SHA.

## Goals / Non-Goals

**Goals:**

- Rerunnable with no duplicates, so the App's `workflow_run` handler (#57) and the hourly reconcile can call the same code.

**Non-Goals:**

- See proposal.

## Decisions

### Adapter, in `github/adapters/runs.ts`

`listWorkflowRunsSince(client, { repo, workflow, since })` calls `listWorkflowRuns` with `created: ">=<since>"` (paginated) and returns `WorkflowRun & { headSha }`. Environments come from deployments, looked up once per distinct SHA with the existing helper.

### `syncDeploys(client, config, release, { at, actor })`, in `release/sync.ts`

1. `since` is the `at` of the trusted `release.opened` event. Without one, it's an error: run `mishka open --resume`.
2. For each repo with `deploy`, list the runs since then. Keep the completed ones whose `environment` is a configured environment not after `manifest.env`. Runs with no deployment environment are reported as warnings ("run N has no deployment environment; set `environment:` on its deploy job") and skipped.
3. Oldest first, for each run not already recorded (a trusted `deploy.run` with that `run_id`):
   - Post `deploy.run`.
   - If `headSha` isn't the manifest SHA for that repo, also post `deploy.mismatch` (once per repo, environment and deployed SHA).
4. Deploy items, through `updateIssueGuarded` on the Deploy sub-issue: each environment's section is re-rendered with `rerenderSection`, and then each item's state is set:
   - Ticked, when its environment has a successful recorded run of the manifest SHA.
   - Carrying a `warning` "Deployed `abc999`, not the manifest SHA" (shown after the item text), when the latest recorded run for it was a mismatch.
   - Left as is otherwise. A failure never unticks a box a person ticked.

`DeployView` repo items gain `ticked?: boolean` and `warning?: string`, and the template renders both. `mergeCheckboxState` keeps a person's ticks, and Mishka's `ticked` can only add one.

### CLI

`mishka sync [--version] [--json]` runs `requireOwner` and then `syncDeploys`. It prints a line per recorded run and the warnings.

## Risks / Trade-offs

- [Runs whose deploy job sets no environment can't be placed] → They're reported, not guessed.

## As built

Where the build differs from, or adds to, the decisions above:

- A box is ticked only by the sync that records the successful run of the manifest SHA. Later syncs leave it as a person set it. So a run recorded while its SHA was outside the manifest does not tick the box after a later manifest revision takes that SHA in.
- The checklist is written before the events are posted. A sync that stops in between leaves its runs unrecorded, and the next sync records and ticks them.
- A mismatch warning is cleared only by a later successful run of the manifest SHA in that environment, not by a failed one.
- A run is recorded again when a re-run concludes differently, since a re-run keeps its run ID.
- `deploy.mismatch` is posted before its `deploy.run`, so that a sync that stops between the two does not lose it.
- Runs in a locked or unlisted environment are warned about and not recorded.
- Environment names are matched without regard to case.
- The deployed SHA is the run's head commit. Workflows that deploy a SHA given as an input are not covered in the MVP.
- A run is placed in one environment.
- Concurrent syncs are not guarded against here. The App serialises them per release (#53). In self-managed mode, one owner runs sync at a time.
