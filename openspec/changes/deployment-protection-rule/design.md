# Design

## Context

- **Promote and gates (#44, #45).** Promote moves `manifest.env` forward only after the previous environment's gates have passed or been waived, and records them in the release issue's gates sections and events.
- **App runtime (#57).** Provides `releasesFor`, `load`, `botLogin` and `keyFor`.
- **App manifest (#51).** Already requests `deployments: write` and the `deployment_protection_rule` event.
- **Webhook payload.** Carries `environment`, `deployment.sha`, `deployment_callback_url`, `repository` and `installation`.

## Goals / Non-Goals

**Goals:**

- Approve exactly what the release record allows, and give a reason for every rejection.

**Non-Goals:**

- See proposal.

## Decisions

### Environment mapping

A GitHub environment maps to the Mishka environment of the same name, case-insensitively. An environment Mishka doesn't know is rejected with "mishka.yml has no environment <name>".

### `protectionDecision`, in core

It is pure. It takes the resolved config, the release, the gate reports read from the issue for the environment before the target, the repo, the target environment and the sha. Rules, in order:

1. The repo isn't in the manifest's changed repos → rejected, "<repo> is not part of release <version>".
2. The sha differs from the manifest's sha → rejected, "expected <manifest sha>, got <sha>".
3. The target's index is greater than `manifest.env`'s index → rejected, "release <version> is in <env>; promote to <target> first". The open gates of `manifest.env` are listed, from the recorded state; a gate that isn't recorded as passed or waived counts as open.
4. A gate of any environment before the target isn't recorded as passed or waived for the manifest's revision → rejected, listing those gates. A new revision keeps `manifest.env` but no gate result, so rule 3 alone would let a SHA that no gate has seen into a later environment. To unblock, the sign-off is ticked again, or a release owner waives the gate.
5. Otherwise → approved, "release <version>, <repo> at <short sha>".

A release with a trusted `release.closed` or `release.cancelled` event is rejected before these rules.

### Handler, in `handlers/protection.ts`

- **`keyOf`.** Uses the open releases from `releasesFor` for the repo. With none, it returns the key `none:<repo>`, so the handler still answers. With several, it returns only the first key, so that exactly one answer is sent.
- **`handle`.**
  - Calls `load`.
  - When no release covers the deploy, rejects with "no open release covers this deploy".
  - When several releases list the repo, approves if any one release approves, and otherwise rejects with all the reasons. If one could not be read and none approves, sends nothing.
  - Sends the answer to `deployment_callback_url`: POST `{ environment_name, state, comment }` with the installation client. The URL must be exactly the run's `deployment_protection_rule` path of the payload's repo on `https://api.github.com`; only the run number is taken from it, and the client builds the request on its own API origin.
  - Doesn't post an event, because the answer is visible on the run.

  Nothing is sent on an error either. A failed answer is logged and left: the job keeps waiting, and a re-run asks again.

## Risks / Trade-offs

- [Command gates, such as a change-request check, are judged by their recorded result, not run at decision time] → Promote and #55 record them. A stale result means the job waits, never that it runs too early.
