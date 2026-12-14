# Mishka MVP spec

Status: draft · Last updated 2026-12-13 · Owner: @BlaiseMoses01

## Overview

The MVP proves one claim: a single command turns a multi-repo release into a complete, auditable GitHub issue that a team works through to sign-off, and a GitHub App keeps that record current and enforces its gates on real deploys.

Mishka is a GitHub-native release orchestrator for teams that ship several repositories together in batches. It does not deploy anything itself. It coordinates the pipelines, PR templates and conventions each repo already has, and records every decision and piece of evidence in one place.

**Problem.** GitHub issues, PRs and workflows are scoped to one repo. Teams that release several repos together coordinate through spreadsheets, Slack threads and runbooks, with no single record of what shipped, what was checked and who approved it.

**Target users.** Teams that:

- release in batches on a schedule, not continuously
- have several repos that must ship together
- need gates and sign-off (QA, UAT, product owner, change management)
- work in GitHub
- have neither a platform team running GitOps promotion nor budget for enterprise release orchestration

**Design principles.**

- Deterministic first: everything computable from git and GitHub is computed by plain code. Inference (the agent layer) comes after the MVP.
- GitHub is the database: all state lives in issues, sub-issues, comments and tags. No external store; the only server is a small, stateless webhook service that each team hosts itself.
- Orchestrate, don't replace: Mishka triggers and records the team's existing deploy workflows.
- Graceful degradation: any check Mishka cannot automate becomes a manual checkbox, never an error.
- Audit by default: every state change produces an append-only, machine-readable comment.

## Scope

The MVP is a CLI and a self-hosted GitHub App that run one release end to end across a demo org of three service repos, from opening the release issue to tagging what shipped.

| Area | In the MVP | After the MVP |
| --- | --- | --- |
| Interface | CLI (`npx mishka`) and a self-hosted GitHub App; slash commands on the release issue | GitHub Action on the Marketplace, `gh` extension, CLI calling a service API |
| Modes | App mode (bot identity, webhooks) and self-managed mode (CLI only, user token) | Mishka-hosted multi-tenant App |
| Auth | App installation tokens; user token or PAT in self-managed mode | SSO and role-based access for a hosted service |
| Config | `mishka.yml` (central) and `.mishka.yml` (per repo), schema v1 | Overridable templates, policy rules |
| Environments | Declared in the schema; MVP exercises uat and prod | Full promotion dev → QA → UAT → prod |
| Prechecks | Commits ahead, backmerge detection, migrations, env keys, command hooks | More built-in rules, community hooks |
| Deploy | Ordered checklist and links; App blocks protected environments until gates pass | Dispatching workflows from Mishka |
| Testing | PR inventory between last tag and release SHAs | Agent-written behavior-level inventory |
| Gates | Sign-off checkboxes and command hooks, enforced through deployment protection rules | Change request drafting, release windows, freeze checks |
| Events | Webhooks drive refresh and deploy recording; scheduled reconcile as a backstop | Cross-release dashboards |
| Audit | Structured, append-only comments written by the bot, with the human actor recorded | Compliance export, analytics |
| Agent layer | None | Claude Code plugin, skills, optional MCP server |
| Tags | Final tags on shipped SHAs; optional RC tags | Rollback planning |

Out of scope for the MVP: a Mishka-hosted service, GitLab and Azure DevOps, deploy order derived from dependency graphs, dashboards, and anything paid.

## Architecture

Mishka is one TypeScript core library with two front doors: a CLI for local tools and self-managed releases, and a self-hosted GitHub App that reacts to events and enforces gates.

```mermaid
flowchart LR
  CLI["mishka CLI<br/>local tools, queries,<br/>self-managed mode"] --> Core
  App["Mishka App service<br/>webhooks, protection rules<br/>self-hosted, stateless, bot"] -->|runs| Core
  subgraph Core["mishka core library"]
    Config["Config loader"]
    Adapters["Git and GitHub adapters"]
    Prechecks["Precheck engine"]
    Render["Renderer and state"]
  end
  Prechecks -->|JSON| Hooks["Team hook scripts"]
  Adapters <-->|API| GitHub
  subgraph GitHub
    Meta["Meta repo<br/>release issue, audit comments"]
    Services["Service repos<br/>branches, PRs, deploy workflows"]
  end
  GitHub -->|webhooks| App
```

Both front doors run the same core, so prechecks and rendering cannot differ between them; the App adds webhooks and the bot identity, and all state stays in GitHub.

### Stack

| Concern | Choice | Why |
| --- | --- | --- |
| Language and runtime | TypeScript on Node (the version GitHub Actions supports for JS actions) | The later Action runs the same code natively |
| GitHub access | `@octokit/rest`, `@octokit/graphql` | GitHub's own SDK; GraphQL batches sub-issue and PR reads |
| App auth and webhooks | `@octokit/app`, `@octokit/webhooks` | Installation tokens, signature verification, typed events |
| App runtime | Small HTTP server packaged as a container image; serverless adapter later | One image a team can run anywhere; no database |
| CLI | `commander` | Small, stable, typed |
| Config | `yaml`, `zod`, JSON Schema generated from zod | One source of truth for validation and editor autocomplete |
| Templates | Mustache | Logic-less, safe to let users override later |
| Build | `tsup` | Bundled outputs for the CLI and the App service |
| Tests | `vitest` with recorded API and webhook fixtures | Fast tests without network |
| Releasing Mishka | changesets | Until Mishka can release itself |

### Repo layout

One repo, `mishka`, holds the core, the CLI and the App service for the MVP; the Action moves to its own repo later because Marketplace expects `action.yml` at a repo root.

```text
mishka/
  src/
    core/
      config/     # zod schemas, loaders, precedence merge
      github/     # Octokit adapters: compare, PRs, runs, tags, issues
      prechecks/  # built-in rules, command-hook runner
      render/     # Mustache templates, section markers
      state/      # manifest, audit events, checkbox-state merge
      release/    # operations: open, refresh, sync, gate, close
    cli/          # commander entry, one file per command
    app/          # webhook server, event handlers, slash commands,
                  # deployment protection rule responder
  app-manifest.yml  # GitHub App permissions and events, for the manifest flow
  Dockerfile        # App service image
  schemas/          # generated JSON Schemas (config, hook input, hook result)
  templates/        # default issue and comment templates
  test/             # unit, fixtures, e2e scripts for the demo org
```

### Auth

In App mode, Mishka authenticates as its GitHub App with short-lived installation tokens, so every write comes from `mishka[bot]` and each audit event records the human who triggered it. In self-managed mode, the CLI reads a token from `GH_TOKEN` or `gh auth token` and writes as that user. The permissions are the same in both modes and are listed under GitHub App.

## Meta repo convention

A meta repo is any repository with a `mishka.yml` at its root; Mishka finds meta repos by that file, never by name.

- **Discovery:** the App treats every repo it is installed on that has a root `mishka.yml` as a meta repo, so one organization can run many release trains. The CLI uses the meta repo it runs in.
- **Recommended name:** `<product>-releases` (for example `payments-releases`), or `mishka-releases` when an organization has a single release train. `mishka init` suggests this name.
- **Topic:** `mishka init` adds the GitHub topic `mishka-releases`, so every meta repo in an organization can be listed with one search.
- **Mishka's own releases** run from `mishka-release-management/mishka-releases`.

## Development workflow

Every feature issue is built as an [OpenSpec](https://github.com/Fission-AI/OpenSpec) change.

1. `/opsx:propose` from the issue. The issue's requirements and scenarios seed the change's spec delta under `openspec/changes/<change>/specs/<capability>/spec.md`.
2. A maintainer reviews and approves the proposal and spec before implementation starts.
3. `/opsx:apply` implements the tasks. Each scenario becomes a named test.
4. The PR closes the issue; `/opsx:archive` runs after merge and updates `openspec/specs/`.

`openspec/specs/` holds only behavior that exists. This document is design context, not a live spec. Chores, tests infrastructure and docs issues skip OpenSpec.

## Configuration

Two YAML files configure Mishka: `mishka.yml` in a release meta repo, owned by the tech lead, and an optional `.mishka.yml` in each service repo, owned by that repo's team. Both carry `version: 1` and are validated against a JSON Schema generated from zod, so editors autocomplete them.

### mishka.yml (meta repo)

Defines which repos ship together, in what order, through which environments, and who signs off.

```yaml
version: 1
release:
  id: "rel/{version}"          # shared tag namespace across repos
  rc_tags: false
  issue_labels: [release]

environments:
  - name: uat
    gates:
      - type: signoff
        approvers: ["@blaise"]
  - name: prod
    gates:
      - type: command            # e.g. change request approved
        run: ./scripts/check_cr.sh
        label: Change request approved
      - type: signoff
        approvers: ["@blaise", "@po-handle"]

repos:
  - name: api
    repo: acme/api
    source: develop
    target: main
    deploy:
      workflow: deploy.yml
      inputs: { env: "{environment}" }
  - name: web
    repo: acme/web
    source: develop
    target: main
    deploy:
      workflow: deploy.yml
  - name: worker
    repo: acme/worker
    source: develop
    target: main

deploy_order:                  # list = sequential, nested list = parallel group
  - api
  - [web, worker]

testing:
  include_labels: [feature, bug]
  exclude_labels: [chore, deps]

prechecks:                     # command prechecks are defined only here
  - id: feature-flags
    type: command
    run: python scripts/check_flags.py
    label: Feature flags configured
    repos: [api]               # always runs for these; other repos can opt in by id
```

### .mishka.yml (service repo, optional)

Declares facts about the repo. Anything missing falls back to a manual checkbox. It holds data only, never a command, and may name central prechecks by ID.

```yaml
version: 1
hooks:
  migrations: ["db/migrations/**"]
  env_schema: .env.example
prechecks: [feature-flags]     # ids of prechecks defined in mishka.yml
```

### Precedence

- The central file decides membership, order, environments, gates and approvers.
- Commands come only from the central file. Anyone who can merge to a service repo could otherwise run code on a release owner's machine, with their token.
- The repo file decides facts about the repo: paths and schema files. It can add a central precheck for itself, but not define or remove one.
- When both set the same key, the central file wins.
- Unknown keys are errors, not warnings.

## Release lifecycle

A release freezes one SHA per repo at open, promotes that same manifest through each environment, and tags only the SHAs verified as deployed.

```mermaid
flowchart LR
  Open["mishka open<br/>manifest rev 1"] --> Pre["Prechecks"] --> Dep["Deploy to env<br/>sync records runs"] --> Test["Test, sign off<br/>env gates"] --> Next{"Next env?"}
  Next -->|yes| Dep
  Next -->|no| Close["mishka close<br/>verify SHAs, tag,<br/>backmerge items"]
  Fix["Fix pushed mid-release"] --> Ref["mishka refresh<br/>manifest rev N+1"] --> Pre
```

The main path runs left to right once per environment; a fix pushed mid-release loops back through `refresh` as a new manifest revision.

### Environments and gates

- Environments are promoted in the order listed in `mishka.yml`. The MVP exercises two (uat, prod).
- Each environment lists its gates. MVP gate types: `signoff` (approvers tick a box) and `command` (a hook returns `pass`), which covers external checks such as an approved change request.
- The next environment's deploy checklist unlocks only when the previous environment's gates pass or are waived with a recorded reason. In App mode, a deployment protection rule on each protected environment enforces this: a deploy job waits until Mishka approves it.

### Manifest revisions

- `open` records each repo's source-branch SHA as revision 1. Nothing touches git.
- When `refresh` finds a moved SHA, it posts a `manifest.revised` event with the compare link, reruns prechecks for that repo only, and adds new PRs to the testing inventory flagged as mid-release.
- Repos with no commits ahead of target are marked `unchanged` and skipped in deploy and tagging.

### Tagging

- Final tags go on the SHAs in the last manifest revision, once, at `close`. Tags never move.
- Before tagging, `close` checks that each repo's last recorded deploy run used the manifest SHA; a mismatch blocks close.
- Tags use a shared namespace, `rel/{version}` by default, so they never collide with a repo's own semver tags.
- Optional `rc_tags: true` tags each manifest revision as `-rc.N`, for teams whose pipelines deploy from tags.

### Backmerges

- **Before the release:** prechecks list target-branch commits missing from the source branch as `backmerge.required`.
- **After the release:** if any shipped SHA sits on the target branch but not the source, `close` adds a post-release backmerge item for that repo.

## GitHub App

The App is a stateless webhook service that each organization registers and hosts itself; it keeps the release record current, writes as `mishka[bot]`, and blocks protected deploys until gates pass.

### Hosting and registration

- **Self-hosted per organization.** Each org registers its own App through GitHub's App manifest flow (`mishka app create` generates the manifest and walks through registration). No third party holds credentials, which matters for regulated teams.
- **One container image.** The service needs only three secrets: the App ID, its private key and the webhook secret. It keeps no database; every handler reads state from the release issue.
- **Install scope.** The App is installed on the meta repo and every service repo listed in `mishka.yml`. `mishka doctor` reports any repo the App cannot reach.

### Permissions

| Permission | Access | Used for |
| --- | --- | --- |
| Metadata | Read | Required by GitHub |
| Contents | Read and write | Compare, read `.mishka.yml`, create tags |
| Pull requests | Read | Testing inventory |
| Issues | Read and write | Release issue, sub-issues, audit comments |
| Actions | Read | Deploy workflow runs |
| Deployments | Read and write | Respond to deployment protection rules; read which environment a run deployed to (read is enough for a token) |
| Members (organization) | Read | Read team membership, for team approvers |

### Events and handlers

| Event | Handler |
| --- | --- |
| `issue_comment` with `/mishka <command>` | Run `open`, `refresh`, `promote`, `waive`, `close` or `cancel`; record the commenter as actor |
| `issues` edited (a box ticked or unticked) | Re-evaluate gates for that environment; post `gate.passed` when complete |
| `push` to a release source branch | Run `refresh` for that repo while a release is open |
| `workflow_run` completed for a deploy workflow | Record `deploy.run`; flag `deploy.mismatch` when the SHA is not in the manifest |
| `deployment_protection_rule` | Approve when the environment's gates have passed and the SHA matches the manifest; otherwise reject with the open gates listed |

### Slash commands

People who never open a terminal drive the release from the issue: `/mishka promote prod`, `/mishka waive cr-approved "CAB approved offline, CHG0012345"`, `/mishka close`. Only users listed as approvers for a gate can waive it.

### Reliability rules

- Verify every webhook signature and ignore duplicate deliveries by delivery ID.
- Process events for one release one at a time, using a per-issue lock in memory and the issue's `updated_at` as a write guard.
- Every handler is idempotent and safe to replay.
- A scheduled `mishka refresh` run, hourly while a release is open, reconciles anything a missed webhook skipped.

### CLI in App mode

In App mode, the CLI keeps local tools (`init`, `validate`, `hook test`, `doctor`), queries (`status`, `log`) and `--dry-run` previews; release actions go through slash commands so the bot performs every write. Self-managed mode keeps all CLI commands writing directly as the user. A CLI that calls the App service directly comes after the MVP.

## CLI commands

Release actions run as CLI commands in self-managed mode and as slash commands in App mode, both through the same core; every command supports `--dry-run`, which prints the planned operations as JSON instead of writing, and `--json` for machine-readable output.

| Command | What it does | Writes | Available as |
| --- | --- | --- | --- |
| `mishka init` | Scaffolds `mishka.yml` in a meta repo | Local files | CLI |
| `mishka validate` | Validates config files; checks repo access and branch existence | Nothing | CLI |
| `mishka doctor` | Checks token or App installation, permissions, and that every listed repo is reachable | Nothing | CLI |
| `mishka hook test <hook>` | Runs a hook from the meta repo's `mishka.yml` with sample or recorded input and validates its output | Nothing | CLI |
| `mishka app create` | Generates the App manifest and walks through registration | Local `.env` for the service | CLI |
| `mishka status`, `mishka log` | Shows the release state and audit events, `--json` for scripts and agents | Nothing | CLI |
| `open <version>` | Freezes the manifest (rev 1), runs prechecks, builds the testing inventory, creates the release issue and sub-issues | Issue, sub-issues, first audit comment | CLI (self-managed), slash command or issue form (App) |
| `refresh` | On a moved SHA, posts a new manifest revision, reruns that repo's prechecks, adds new PRs flagged as mid-release | Mishka-owned sections, audit comments | CLI, slash command, `push` webhook |
| `sync` | Records deploy runs for manifest SHAs; flags mismatches | Audit comments, deploy checklist status | CLI (self-managed), `workflow_run` webhook (App) |
| `promote <env>` | Opens the next environment once the current one's gates pass | Deploy checklist for that environment | CLI, slash command |
| `waive <gate> --reason` | Waives a gate; only listed approvers may | `gate.waived` event | CLI, slash command |
| `close` | Checks gates, verifies deployed SHAs, tags shipped SHAs, adds backmerge items, closes the issue | Tags, final audit comment, issue state | CLI, slash command |
| `cancel` | Closes the release without tagging and records why | Audit comment, issue state | CLI, slash command |

**Behavior rules.**

- Every command is idempotent: running it twice in a row changes nothing the second time.
- Commands never edit content outside Mishka's section markers.
- A failed write leaves earlier writes in place and reports exactly which operation failed; rerunning resumes from there.
- `close` refuses when a gate is open; waiving a gate is a separate, recorded action by a listed approver.
- Exit codes: 0 success, 1 validation or gate failure, 2 GitHub API or auth error.

## State and rendering

All release state lives in GitHub as hidden HTML comments inside issue bodies and comments, so Mishka needs no database and humans can still edit everything around it.

### Section markers

Mishka owns only the content between its markers and never touches anything outside them.

```markdown
<!-- mishka:begin precheck:api -->
- [x] <!-- mishka:item precheck:api:migrations --> Migrations reviewed (2 files)
- [ ] <!-- mishka:item precheck:api:env --> New env keys configured: `PAYMENTS_URL`
<!-- mishka:end precheck:api -->
```

On every render, Mishka first reads the checkbox state of each item ID, regenerates the section, then reapplies the saved state. Ticked boxes survive a refresh. An item whose underlying fact changed (for example, a new migration file) is reset and noted in an audit comment.

### Manifest block

The parent issue body holds the current manifest:

```markdown
<!-- mishka:manifest {"v":1,"rev":2,"env":"uat","repos":{"api":{"sha":"def456","status":"changed"},"web":{"sha":"9ab1c2","status":"unchanged"}}} -->
```

It stores SHAs and statuses only. GitHub limits an issue body to about 65,000 characters, so details go in comments.

### Audit events

Each audit comment is readable prose plus one hidden header:

```markdown
<!-- mishka:event {"v":1,"type":"deploy.run","repo":"api","run_id":123456,"sha":"def456","conclusion":"success","at":"2026-12-10T14:02:00Z"} -->
**api** deployed `def456` to uat: [run 123456](https://github.com/acme/api/actions/runs/123456) succeeded.
```

| Event type | Emitted by | Payload highlights |
| --- | --- | --- |
| `release.opened` | `open` | version, environments, repo list |
| `manifest.revised` | `open`, `refresh` | rev, per-repo old and new SHA, compare URL |
| `precheck.result` | `open`, `refresh` | repo, check id, status, summary |
| `deploy.run` | `sync` | repo, run id, SHA, conclusion, environment |
| `deploy.mismatch` | `sync`, `close` | repo, deployed SHA, manifest SHA |
| `gate.passed` / `gate.waived` | `close` | gate id, actor, reason |
| `tag.created` | `close` | repo, tag, SHA |
| `backmerge.required` | `open`, `close` | repo, commits missing from source |

Audit comments are append-only. A correction is a new event that references the earlier one, never an edit.

## Hook contract

Command hooks let teams add checks in any language: Mishka runs an executable, sends context as JSON on stdin, and reads one JSON result from stdout. This contract is versioned separately from the config, because other people's code depends on it.

**Input** (stdin, also written to the file named in `MISHKA_HOOK_INPUT`):

```json
{
  "contract": 1,
  "release": { "version": "1.4.0", "id": "rel/1.4.0", "issue": 482 },
  "stage": "precheck",
  "environment": "uat",
  "repo": { "name": "api", "full_name": "acme/api" },
  "base": "abc123",
  "head": "def456",
  "manifest_rev": 2,
  "changed_files": ["db/migrations/0042_add_index.sql"]
}
```

**Output** (stdout):

```json
{
  "status": "pass",
  "summary": "3 new flags, all defined",
  "details": "Optional markdown shown in the audit comment",
  "links": ["https://example.com/flags"]
}
```

**Rules.**

- `status` is one of `pass`, `fail`, `warn` or `manual`. `manual` renders an unticked checkbox for a human to resolve.
- Exit code 0 with valid JSON is required; anything else is recorded as `fail` with stderr attached.
- Default timeout is 120 seconds, configurable per hook.
- Hook commands are defined only in the meta repo's `mishka.yml`, and run from the meta repo checkout. The input describes the service repo being checked. A central command should not execute code fetched from a service repo.
- A precheck runs for a changed repo when its `repos` lists that repo, or the repo's `.mishka.yml` lists its ID. An unknown ID is a config error.
- `mishka open --dry-run` lists each command with the repos it will run for.
- Hooks run in the caller's environment with the caller's credentials. Mishka never runs hooks on infrastructure it owns.
- Gate hooks (such as a change request check) use the same contract with `stage` set to `gate`.

## Testing and demo org

A dedicated demo GitHub org with a meta repo and three small service repos is both the end-to-end test bed and the README demo.

| Repo | Purpose | Seeded scenario |
| --- | --- | --- |
| `demo-meta` | Holds `mishka.yml` and the release issues | Two environments (uat, prod), one command gate |
| `demo-api` | Service with migrations | New migration file on `develop` |
| `demo-web` | Service with config | New key in `.env.example` |
| `demo-worker` | Service with drift | Hotfix commit on `main` missing from `develop` |

Each service repo has a `deploy.yml` workflow that deploys to nothing: it echoes the SHA and environment and succeeds, or fails when a test input says so.

**Test layers.**

- **Unit:** renderers, marker parsing, checkbox-state preservation, config validation, hook result parsing. Pure functions, no network.
- **Recorded API:** git and GitHub adapters against recorded fixtures (compare, PR listing, workflow runs, tags).
- **End to end:** a script resets the demo org to a known state, then runs `open` → tick boxes via API → `refresh` → push a fix → `refresh` → `sync` → `close`, and asserts on issue bodies, audit events and tags.

The idempotency test is mandatory: run every command twice and assert the second run produces zero writes.

**App tests.**

- **Webhook fixtures:** recorded payloads for each handled event, replayed against the handlers, including duplicate deliveries and out-of-order arrivals.
- **Signature checks:** unsigned or wrongly signed payloads are rejected.
- **Protection rule end to end:** a demo deploy job targeting `prod` stays waiting until the uat gates pass, then runs; a job on a SHA outside the manifest is rejected.
- **Missed webhook:** with the service stopped mid-release, the scheduled reconcile brings the record back to the correct state.

## Milestones and done criteria

The build runs in six milestones, each ending in something demonstrable on the demo org; dates are open until weekly capacity is set.

1. **Foundations.** Config schema with zod and generated JSON Schema, `init`, `validate`, `doctor`, git and GitHub adapters (compare, PR listing, tags, workflow runs), demo org seeded.
   - Done when `validate` passes on the demo org and fails clearly on three broken configs.
2. **Open a release.** Prechecks (commits ahead, backmerge detection, migrations, env keys, command hooks), `hook test`, renderers with section markers, `open` with sub-issues.
   - Done when one command produces the full release issue for all three service repos.
3. **Idempotent refresh.** Checkbox-state preservation, manifest revisions, per-repo precheck reruns, mid-release PR flagging.
   - Done when ticked boxes survive two refreshes and a pushed fix produces exactly one `manifest.revised` event.
4. **Sync, gates and close.** `sync`, SHA mismatch detection, environment gates, `promote`, `waive`, tagging, post-release backmerge items, `close`, `cancel`.
   - Done when a full self-managed release on the demo org ends with tags on the shipped SHAs and a closed issue.
5. **GitHub App.** `app create` and the manifest flow, webhook server and handlers, slash commands, deployment protection rule responder, scheduled reconcile, container image.
   - Done when the same release runs in App mode with every write from `mishka[bot]` and a `prod` deploy job blocked until gates pass.
6. **Ship the MVP.** README written around a recorded demo run in both modes, npm package and container image published, end-to-end tests in CI.
   - Done when a new user can run the self-managed demo from the README in under 15 minutes and stand up the App in under an hour.

**MVP done means all four hold:**

- [ ] A full release runs end to end on the demo org: one repo with migrations, one with an env change, one with a pending backmerge.
- [ ] Running any command twice changes nothing, and ticked boxes survive.
- [ ] Someone reading only the closed issue can reconstruct what shipped, what was checked, who approved it and when.
- [ ] In App mode, a deploy to a protected environment cannot run until that release's gates pass.

## Open questions and risks

The biggest technical risk is preserving human checkbox state across re-renders; the biggest adoption risk is teams whose release process lives in Jira.

| Item | Type | Current lean |
| --- | --- | --- |
| Checkbox-state preservation breaks under concurrent edits by people and the bot | Risk | Per-issue lock in the service, `updated_at` as a write guard; retry once, then report |
| Webhooks missed while the service is down leave the record stale | Risk | Hourly scheduled reconcile while a release is open; every handler safe to replay |
| Enterprise approval to register and host a GitHub App takes months | Risk | Self-managed mode stays fully supported; the App is per-org and self-hosted, so no third party holds credentials |
| Sub-issue API coverage and rate limits for many-repo releases | Risk | Use GraphQL where it batches; budget calls per handler and log them |
| Product owners and release managers work in Jira, not GitHub issues | Risk | Keep GitHub as source of truth; Jira summary sync after the MVP |
| Hidden-comment state can be deleted by a human editing the issue | Risk | Detect a missing or corrupt manifest and rebuild it from audit events |
| In App mode, should `open` also accept the CLI acting as the user? | Question | No for the MVP: slash command or issue form, so the bot performs every write |
| Serverless deployment of the App service | Question | Container image first; a serverless adapter once handler run times are measured |
| Tag namespace default: `rel/{version}` or date-based `release/{date}` | Question | `rel/{version}`, configurable |
| npm package name and GitHub org name | Question | Reserve `mishka` variants before publishing |
| Employer IP and outside-activity policy | Question | Confirm before the repo goes public; build on personal time and equipment |
