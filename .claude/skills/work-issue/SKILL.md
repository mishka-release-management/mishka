---
name: work-issue
description: Take one Mishka GitHub issue through the board and the OpenSpec lifecycle, from Ready to a reviewed pull request. Use when asked to work, plan, build or remediate an issue.
---

# Work an issue

This skill runs one issue through `docs/contributing/workflow.md`. Read that file if anything here is unclear; it wins over this summary.

## 0. Find out where the issue is

Read the issue with `gh issue view <number> --comments`, including its labels, "Blocked by" list and capability. Check its board column and continue from the matching step:

| Column | Continue at |
|---|---|
| Ready | 1 |
| In Planning | 2 |
| Review Requested | 3 (wait unless the maintainer commented) |
| In Progress | 4 |
| Changes Requested | 6 |

If any "Blocked by" issue is still open, stop and say so.

If the issue is labeled `type/chore`, `type/test` or `area/docs`, skip steps 2 and 3: create the branch, move the issue to In Progress and go to step 4 without an OpenSpec change.

## 1. Pick up

Assign yourself and move the issue to **In Planning**.

## 2. Plan

1. Derive the change name from the issue title in kebab-case, for example `add-config-schema-v1`.
2. Run `/openspec-propose <change-name>` with the issue as input.
3. At the top of `proposal.md`, add `Issue: #<number>`.
4. Copy the issue's requirements and scenarios into `openspec/changes/<change>/specs/<capability>/spec.md`, using the capability named in the issue.
5. Run `openspec validate <change>` and fix any errors.
6. Create the branch `<type>/<number>-<change-name>` from `develop`, where type is `feature`, `fix` or `chore`. Commit only `openspec/changes/<change>/`.
7. Push and open a **draft** pull request into `develop` with `.github/pull_request_template.md` filled in for the plan.
8. Move the issue to **Review Requested** and stop. Do not write source code.

## 3. Wait for plan approval

Continue only when the maintainer has commented `plan approved` on the pull request or issue. If they asked for plan changes, update the artifacts on the same branch, push, reply on the pull request and stay in Review Requested.

## 4. Build

1. Move the issue to **In Progress**.
2. Run `/openspec-apply-change <change>` and work through `tasks.md`, ticking tasks as you finish them.
3. Every scenario gets at least one test whose name contains the scenario title.
4. Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `openspec validate <change>`.
5. Add a changeset if a published package changed.
6. Push, and fill in the Changes and Testing sections of the pull request.

## 5. Hand off for review

Move the issue to **In Review** and tell the orchestrator. The orchestrator reviews the diff against the spec. When it passes, the orchestrator marks the pull request ready for review for the maintainer's final review.

## 6. Remediate

When the issue is in **Changes Requested**, move it to **In Progress**, address every review comment on the same branch, and reply to each comment with what changed. If a fix changes the plan, update the change artifacts with `/openspec-update-change` first. Then go back to step 5.

## 7. After merge

Once the maintainer merges, run `/openspec-archive-change <change>` in a follow-up commit and move the issue to **Done**.
