# Design

## Context

The #16 client handles auth, rate limits and counting. GitHub's runs API (`GET /repos/{owner}/{repo}/actions/workflows/{file}/runs?head_sha=`) does not return a run's `workflow_dispatch` inputs, so the "environment input" in the issue's scenario can't be read from the run itself.

## Goals / Non-Goals

**Goals:**

- Tagging that is idempotent and can never move a tag.
- The environment of each run, from a source GitHub records reliably.

**Non-Goals:**

- Annotated tags with messages. See the decision below.

## Decisions

### Lives in core

`packages/core/src/github/adapters/tags.ts` exports `createTag(client, { repo, tag, sha })`, returning `{ created: boolean }`. `runs.ts` exports `listWorkflowRuns(client, { repo, workflow, sha })`, returning `{ id, url, status, conclusion, environment: string | null, createdAt, updatedAt, runStartedAt }[]`.

### Lightweight tags through the refs API

`POST /repos/{owner}/{repo}/git/refs` with `refs/tags/<tag>` and the SHA. On 422 "Reference already exists", we read the ref, peeling annotated tags to their commit. Same SHA: return `{ created: false }`. Different SHA: throw `TagConflictError` naming the tag, the existing SHA and the requested SHA. We never call the update-ref endpoint, so moving a tag is impossible in code, not just by convention.

Lightweight over annotated: an annotated tag needs a second call to create the tag object, and who and why is already recorded in the `tag.created` audit event. If you'd rather have annotated tags, that is one more call per repo and doesn't change the spec.

### Run environment from GitHub deployments

A job with `environment: uat` makes GitHub create a deployment for that environment and SHA. So after listing runs, we make one call, `GET /repos/{owner}/{repo}/deployments?sha=`, read each deployment's statuses, and match the `log_url` or `target_url` of the newest one that links to a run to a run id (the `inactive` status GitHub adds when a deployment is replaced may carry no link). A run linked from several deployments takes the newest one's environment. The matched deployment's `environment` becomes the run's `environment`. A run with no deployment gets `null`.

Alternatives considered:

- Parsing `run-name` or `display_title`, which would make users follow a naming convention. Rejected as fragile.
- Reading job logs. Rejected: slow and needs extra permissions.

## Risks / Trade-offs

- [Deploy workflows whose jobs don't declare `environment:` report no environment] → `sync` (#43) then records the run with environment unknown rather than failing. The protection rule (#58) needs `environment:` anyway, so App-mode users will have it. `mishka doctor` can warn about it later.
- [One deployments call per repo and SHA, plus one status call per deployment] → Usually one or two deployments per SHA, and all calls count toward the budget.
