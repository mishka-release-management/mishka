# Development workflow

Mishka is built issue by issue, with spec-driven development through [OpenSpec](https://openspec.dev). The GitHub Project board tracks where each issue is, and each board column matches one step of the OpenSpec lifecycle.

## Roles

- **Maintainer** (Blaise): approves plans, does the final review, and merges.
- **Orchestrator**: a lead agent that picks issues that are ready, hands them to worker agents, and reviews their code before the maintainer sees it.
- **Worker agents**: plan and build one issue each.

## Board columns and the OpenSpec lifecycle

| Column | Who acts | What happens | OpenSpec step |
|---|---|---|---|
| **Ready** | Orchestrator | Every issue in the issue's "Blocked by" list is closed, so it can be worked on. The orchestrator moves an issue here when it can be handed out. | none |
| **In Planning** | Worker | The worker reads the issue and the codebase, then writes the OpenSpec change. It creates the feature branch, commits the change artifacts and opens a draft pull request. No source code is written yet. | `/openspec-explore`, `/openspec-propose` |
| **Review Requested** | Maintainer | The maintainer reviews the proposal and spec on the draft pull request. When the plan is good, the maintainer comments **`plan approved`** on the pull request. | review of proposal, specs, design, tasks |
| **In Progress** | Worker | The worker implements the tasks and writes the tests, on the same branch. | `/openspec-apply-change` |
| **In Review** | Orchestrator, then maintainer | The orchestrator does a code review and sends findings back to the worker. Once it passes, the pull request is marked ready for review and the maintainer does the final review. | `openspec validate` |
| **Changes Requested** | Worker | The maintainer asked for changes. A worker picks the issue back up, moves it to In Progress and fixes it, then it returns to In Review. | `/openspec-update-change` if the plan changes |
| **Done** | Maintainer | The maintainer approves and merges. The change is then archived, which merges its spec deltas into `openspec/specs/`. | `/openspec-archive-change` |

```text
Ready -> In Planning -> Review Requested -> In Progress -> In Review -> Done
                              ^                  ^             |
                              |                  +-------------+
                              |                Changes Requested
                              +-- plan needs rework
```

## Step by step

1. **Pick up.** Take only issues in **Ready**. Assign yourself and move the issue to **In Planning**.
2. **Plan.** Run `/openspec-propose` with the issue. Name the change after the issue in kebab-case, for example `add-config-schema-v1`, and put `Issue: #<number>` at the top of `proposal.md`. Copy the issue's requirements and scenarios into the spec delta under the capability the issue names (`openspec/changes/<change>/specs/<capability>/spec.md`). Run `openspec validate <change>`.
3. **Open the plan for review.** Create a branch named `<type>/<issue-number>-<change-name>`, for example `feature/6-add-config-schema-v1`. Commit only the files under `openspec/changes/<change>/`, push, and open a **draft** pull request into `develop` using the pull request template. Move the issue to **Review Requested** and stop.
4. **Wait for approval.** Do not write source code until the maintainer comments `plan approved`. If the maintainer asks for plan changes instead, update the artifacts on the same branch and leave the issue in Review Requested.
5. **Build.** Move the issue to **In Progress** and run `/openspec-apply-change`. Every scenario becomes at least one test whose name contains the scenario's title. Tick the tasks in `tasks.md` as you go. Run the lint, type-check and test commands before you push.
6. **Orchestrator review.** Move the issue to **In Review**. The orchestrator reviews the diff against the spec. Findings go back to the worker; once it passes, the orchestrator marks the pull request ready for review.
7. **Final review.** The maintainer either approves or requests changes. Requested changes move the issue to **Changes Requested**, and a worker picks it up again from step 5.
8. **Merge and archive.** After the maintainer merges, run `/openspec-archive-change` for the change in a follow-up commit, and the issue moves to **Done**.

## Issues that skip OpenSpec

Issues labeled `type/chore`, `type/test` or `area/docs` change no product behavior, so they skip the proposal and spec. They go from **Ready** straight to **In Progress**, then through **In Review** as usual.

## Branches

- Branch prefixes: `feature/`, `fix/` and `chore/`.
- Branch from `develop` and open pull requests into `develop`. `main` only receives promotions from `develop`.
- A pull request closes its issue with `Closes #<number>`, and includes a changeset when it changes a published package. GitHub only closes issues automatically for pull requests merged into the default branch, so `develop` should be the repository's default branch.

## End-to-end tests

The test plan's cases run against the `mishka-demo` sandbox org from the private `e2e/` package. See [End-to-end tests](e2e.md) for running them locally, keeping an App up for manual testing, and the CI setup.
