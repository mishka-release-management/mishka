# Design

## Context

- The design context is the "Testing and demo org" section of `docs/design/mvp-spec.md`: a meta repo and three service repos, each service seeding one precheck (migration, env key, backmerge), and a `deploy.yml` that deploys to nothing.
- The tool acts as the user with their own token (`GH_TOKEN`, `GITHUB_TOKEN`, then `gh auth token`). Its own small GitHub client (`tools/sandbox/src/github.ts`, borrowed from core's) paces and retries requests and redacts tokens.
- Mishka finds a release's pull requests through `associatedPullRequests` of the commits between two refs (`adapters/pulls.ts`). Seeded work must therefore arrive through real merged pull requests, not bare commits.
- The Git Data API cannot write to an empty repository, and every write of a file under `.github/workflows/` needs the `workflow` scope.
- Rulesets protect branches on public repos in the Free plan; private repos would need a paid plan.
- The sandbox owner is the user, who admins the org. The App is installed later by hand and has no part in setup.

## Goals / Non-Goals

**Goals:**

- One command, safe to rerun, that turns an empty org into a sandbox ready for `mishka open 0.1.0`.
- A reset that brings the same branch contents and the same scenario every time, without deleting repositories.
- A dry run that shows every write.
- Writes confined to the named org and to repos the command owns.

**Non-Goals:**

- Creating the org, installing the App, deleting repos.
- Configurable repo names, stacks or scenarios.
- Running end-to-end tests.

## Decisions

### Where the code lives

The sandbox is a throwaway tool, not a product feature, so it lives in one self-contained package, `tools/sandbox` (`mishka-sandbox`, private), and not in `packages/core` or `packages/cli`. The product CLI stays small, and a user runs the tool once with `npx github:mishka-release-management/mishka-sandbox init <org>` and discards it. The command line lives in one constant, `RUN` in `src/run.ts`, which the summary and the generated demo-meta README use.

- The package depends on Octokit, `commander` and `yaml` only. It must not import `@mishka/core` or `@mishka/cli`, so that it can move to its own repository. `@mishka/core` is a dev dependency used by one test, which parses the generated `mishka.yml` and `.mishka.yml`.
- `src/github.ts`: a small client with pagination, REST methods and throttling, a token from `GH_TOKEN`, `GITHUB_TOKEN` or `gh auth token`, a `fetch` option for tests, and token redaction in error messages.
- `src/adapters/`: GitHub calls for org lookup, repo create and topics, rulesets, environments, Actions workflow permissions (repo and org), git blobs, trees, commits and refs, pull request create and merge, issue and pull request close, tag deletion, file reads and Projects v2 through GraphQL.
- `src/sandbox/`:
  - `blueprint.ts`: pure data. Given the org and the owner's login, it returns the four repos: their topics, default branch, environments, files, the history of each branch, the seeded pull requests, and the Project's columns. No network.
  - `files/`: the file contents of each repo as TypeScript string constants, so the build needs no asset copying.
  - `state.ts`: reads what exists (org, repos, topics, branches, settings, Project) into one snapshot.
  - `plan.ts`: compares the snapshot with the blueprint and returns an ordered list of steps, each with a one-line description and an `apply` function. `--reset` adds the reset steps. Dry run prints the descriptions; a real run applies them in order.
  - `index.ts`: `planSandbox(client, { org, owner, reset })` and `applySandbox(client, plan, onStep)`.
- `src/command.ts`: `mishka-sandbox init <org> [--reset] [--dry-run] [--yes] [--app <slug>] [--json]` with `commander`. It resolves the viewer's login, checks scopes, asks for confirmation before a reset with `node:readline/promises` (the prompter is injectable for tests), prints steps as they run and the final summary. `src/cli.ts` is the bare entry point behind the `mishka-sandbox` bin.
- Exit codes: 0 on success, 1 for a mistake or a refusal, 2 for a GitHub API or auth error.

### Shape of the sandbox

| Repo | Stack | Default branch | Branches | Seeded pull request |
| --- | --- | --- | --- | --- |
| `demo-meta` | config only | `main` | `main` | none |
| `demo-api` | Node (`node --test`) | `develop` | `develop` ahead of `main` by 3 commits | `sandbox/orders-index`: adds `db/migrations/0003_orders_index.sql` into `develop` |
| `demo-web` | static site with a shell check | `develop` | `develop` ahead of `main` by 2 commits | `sandbox/feature-flag-key`: adds `FEATURE_CHECKOUT_V2=` to `.env.example` into `develop` |
| `demo-worker` | Python (`python -m unittest`) | `develop` | `develop` ahead of `main` by 4 commits | `sandbox/hotfix-retry-timeout`: a fix into `main` only |

Different stacks, history lengths and commit dates give each service its own cadence. CI and deploy workflows use only `actions/checkout`, pinned to a full commit SHA with a version comment, and the runner's preinstalled Node and Python.

- **`deploy.yml`** (every service): `workflow_dispatch` with inputs `environment` (required) and `fail` (default `"false"`). One job with `environment: ${{ inputs.environment }}` prints `$GITHUB_SHA` and the environment, then exits 1 when `fail` is `"true"`. The job's environment is what creates the GitHub deployment that `mishka sync` reads.
- **`ci.yml`** (every service): on push and pull request, runs the stack's tests.
- **`.mishka.yml`**: demo-api sets `hooks.migrations: ["db/migrations/**"]`; demo-web sets `hooks.env_schema: .env.example`; demo-worker has only `version: 1`.
- **`mishka.yml`** in demo-meta: `release.owners: ["@<login>"]`; environments `uat` and `prod`, each with a signoff gate approved by `@<login>`; the three repos with `source: develop`, `target: main` and `deploy: { workflow: deploy.yml, inputs: { environment: "{environment}" } }`; `deploy_order: [api, [web, worker]]`. It is rendered as YAML and parsed with `parseCentralConfig` in a test so it always validates. The MVP spec's command gate is left out: hooks stay off for now, and a command gate would run a script on the release owner's machine during a demo.
- **Environments**: `uat` and `prod` on every service repo, created with `PUT /repos/{repo}/environments/{name}`, which is idempotent.
- **Ruleset** "mishka-sandbox: protect main" on each service repo, targeting `refs/heads/main`: `pull_request` with 0 required approvals, `non_fast_forward` and `deletion`, with the repository admin role as an always-bypass actor so reset can rewind `main`.
- **Actions**: repo `default_workflow_permissions: write` and `can_approve_pull_request_reviews: true`. The org-level workflow permission is set the same way first, because the org setting caps the repo setting. This is the one org-level write besides creating repos and the Project.
- **Topics**: `mishka-sandbox` on all four; `mishka-releases` on demo-meta, so meta repo discovery finds it.
- **Project**: an org Project "Mishka sandbox" with its Status field's options set to Backlog, In progress, Ready for release, Released, linked to the four repos. Seeded pull requests are added as Ready for release.

### Deterministic history

Every seeded commit is written through the Git Data API with a fixed author, committer and date (`Mishka Sandbox <sandbox@mishka.invalid>`, dates in the blueprint). The same tree, parents, author, committer and message give the same SHA, so the base history of each branch is the same commit SHAs on every run and every reset.

The repo is created with `auto_init: true`, because the Git Data API cannot write to an empty repository, and its branches are then pointed at the blueprint's root-based history. The auto-init commit is left unreferenced.

The seeded pull requests cannot be deterministic: GitHub writes the merge commit. Their head commits are deterministic, and each is merged with the `merge` method. After a reset the merged trees are identical, only the merge commit SHA and the pull request number differ. That is what "same branch contents and same scenario" means in the spec.

### Planning: what counts as in place

The planner never rewrites content of a branch that exists unless `--reset` is given.

- Repo missing: create it, then every step for it.
- Repo present without the `mishka-sandbox` topic: stop before any write and name it.
- Branch missing: point it at the blueprint's base commit.
- Seeded pull request: seeded when the base branch lacks its file (contents API on that branch) and the branch has not moved on from the seeded history. A sandbox in the middle of a release is never seeded again without `--reset`.
- Default branch: set back to the blueprint's when it differs. Only a repo created in this run has its auto-init branch deleted; a rerun never deletes a branch without `--reset`.
- Topics are set in the same step that creates a repo, so an interrupted first run cannot leave a repo the next run would refuse as foreign.
- Settings (topics, environments, ruleset by name, Actions permissions, default branch, Project, its options, its items and repo links): read, compare, and write only what differs.
- When a branch has moved on from the seeded history, the summary says so and mentions `--reset`.

### Reset

`--reset` adds, per repo and before the seeding steps: close open pull requests and open issues (state reason `not_planned`, with no comment), delete every `rel/*` tag and every branch the blueprint does not name (including old `sandbox/*` heads), and force-update each blueprint branch to its base commit. The seeding steps then run as on a new sandbox, since the base branches no longer hold the seeded files. Closing instead of deleting issues means the meta repo keeps its old release issues closed, which reset's spec allows ("no open release issues").

On the Project, reset removes the items of the four sandbox repos and adds the newly seeded pull requests, so the board shows one card per seed after any number of resets. Items from other repos stay. Replacing the Status options clears every item's Status on GitHub, so the seeded items get theirs set again whenever the options change.

When the ruleset refuses to let an admin rewind `main`, reset turns it off, rewinds, and turns it back on whether or not the rewind worked. If turning it back on fails, the command stops with an error that says `main` is unprotected and links the ruleset's settings; a rerun also turns it back on, since the planner compares the ruleset's enforcement.

A reset always writes: it rewinds and re-seeds even a freshly seeded sandbox, so that the result is the same whatever state it started from. Plain reruns are the idempotent path.

Reset asks for confirmation on a terminal, and needs `--yes` without one or with `--json`, since `--json` hides the list of steps to confirm.

### Safety

- The org is looked up first with `GET /orgs/{org}`. A 404, or a name that is a user, stops the command with the link to create an org (`https://github.com/account/organizations/new`).
- Only repos named in the blueprint are read or written, and only when they carry the topic or are created by this run.
- Scopes: for a classic token (`X-OAuth-Scopes` present), the command needs `repo`, `workflow`, `admin:org` and `project`. Missing ones stop the command with `gh auth refresh -h github.com -s <missing>`. Fine-grained tokens and App tokens show no scopes header; the command goes on and GitHub's own 403s explain any gap, worded through the existing error helpers.
- Dry run sends only GET requests and GraphQL queries, never mutations. A test asserts that.

### Output

Each step prints one line as it runs (`created demo-api`, `would create ruleset on demo-web`). The summary lists the repo and Project links, whether anything was written, any branch that has moved on, and next steps: install the App (`https://github.com/apps/<slug>/installations/new` with `--app`, otherwise the org's installations settings page and `mishka app create`), clone demo-meta, then the walkthrough README, and how to reset with `RUN`. `--json` prints the steps and the summary as JSON.

### Walkthrough

`tools/sandbox/README.md`: create the org, `gh auth refresh` with the scopes, `mishka-sandbox init <org>`, optionally install the App, clone demo-meta, `mishka doctor`, `mishka open 0.1.0`, sign off uat in the issue, `mishka refresh`, dispatch the uat deploys, `mishka sync`, `mishka promote prod`, sign off and deploy prod, `mishka sync`, `mishka close`. Each step says what the user should see. It ends with `mishka-sandbox init <org> --reset`. It names the run command once, at the top, with a note that `mishka-sandbox` stands for it, so it is easy to change. The root README is unchanged.

### Tests

- A stateful in-memory GitHub fake under `tools/sandbox/test/helpers/`, served through the client's `fetch` option. It keeps repos, refs, commits, trees, pull requests, issues, tags, environments, rulesets, settings and a Project. Scenario tests run init, rerun, reset and dry run against it, and count write requests.
- A test computes each seeded commit SHA twice and checks it is stable, and that mishka.yml from the blueprint passes `parseCentralConfig`.
- Command: scope check, confirmation, `--json`, the summary, and exit codes.
- The deploy workflow is a YAML file; a test parses it and checks the inputs, the job's environment, and the `fail` branch.

## Risks / Trade-offs

- **Projects API changes.** Editing a single-select field's options through GraphQL is recent. If it fails, the command warns and leaves the default Status options, so the rest of the sandbox still works.
- **Admin bypass on rulesets.** Reset relies on admins bypassing the ruleset through the API. If a ruleset blocks the forced ref update, reset turns enforcement off for that step and back on after.
- **Public repos.** The sandbox repos are public so rulesets work on the Free plan. They hold only generated sample code.
- **Rate limits.** A fresh sandbox takes a few hundred requests, mostly Git Data writes; the client's pacing handles secondary limits.
- **Not a real run until the org exists.** All tests use the fake. The first real run happens on the `mishka-demo` org once the code is reviewed.
