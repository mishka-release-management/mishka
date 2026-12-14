# Design

## Context

Reconcile (#59) runs on a schedule through the shared ReleaseQueue. The protection handler (#58) decides approve, reject or abstain from the release state and answers through the deployment protection rule endpoint.

## Goals / Non-Goals

**Goals:**

- A missed protection request is answered within one reconcile interval.
- The webhook path and the reconcile path cannot disagree.

**Non-Goals:**

- See proposal.

## Decisions

1. Extract the handler's decision into `decideProtection(release, request)` and use it from both paths.
2. In reconcile, for each repo of each open release, call `GET /repos/{owner}/{repo}/actions/runs?status=waiting` (add it to the runs adapter, paginated). For each run, read its pending deployments and keep those whose environment uses Mishka's rule (`GET .../runs/{run_id}/pending_deployments`, matching the App as a custom protection rule).
3. Answer each through `POST /repos/{owner}/{repo}/actions/runs/{run_id}/deployment_protection_rule` with the same state and comment the handler would send. Abstain means send nothing, as in the handler.
4. Run it as a task for that release on the ReleaseQueue, so it never races a live delivery. A 422 meaning "already answered" is treated as success.

## Risks / Trade-offs

- [Extra API calls per pass] → Only repos of open releases, one list call each, and no writes when nothing waits. Count them against the call budget in the tests.
