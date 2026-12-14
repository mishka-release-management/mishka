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

1. `mishka.yml` doesn't list the repo → abstained.
   Then, if the trusted events don't record the manifest's entry for the repo → rejected, "the manifest in the release issue doesn't match its trusted record" (see below).
   Then, if the release doesn't change the repo → abstained, "<repo> is not part of release <version>". An abstaining release neither approves nor blocks.
2. The sha differs from the manifest's sha → rejected, "expected <manifest sha>, got <sha>".
3. The target's index is greater than `manifest.env`'s index → rejected, "release <version> is in <env>; promote to <target> first". The open gates of `manifest.env` are listed, from the recorded state; a gate that isn't recorded as passed or waived counts as open.
4. A gate of any environment before the target isn't recorded as passed or waived for the manifest's revision → rejected, listing those gates. A new revision keeps `manifest.env` but no gate result, so rule 3 alone would let a SHA that no gate has seen into a later environment. To unblock, the sign-off is ticked again, or a release owner waives the gate.
5. Otherwise → approved, "release <version>, <repo> at <short sha>".

A release with a trusted `release.closed` or `release.cancelled` event that changes the repo is rejected before rules 2 to 5.

### The trusted record

The issue body can be edited by hand, so its SHA and `changed`/`unchanged` status are believed only where the events agree. There must be a trusted `release.opened`; the latest trusted `manifest.revised` must be of the manifest's revision; the last revision to name the repo must have moved it to the manifest's SHA; and the status must be the one the revisions show.

What the events show about `unchanged`: `release.opened` holds no SHAs and no status. Revision 1 names every repo, with a `compare_url` for the changed ones only, and later revisions name the repos they moved. So a repo is recorded as unchanged only when revision 1 names it without a `compare_url` and no later revision moved it. Everything else counts as changed, and a body that disagrees rejects rather than abstains. A repo in neither the manifest nor any revision was added to `mishka.yml` after the release opened, and abstains.

The events can't show a revision that was never posted. Someone who also sets the body back to the last posted revision gets the record's answer for it, which for a repo recorded as unchanged is to abstain.

A missing or unposted event therefore rejects. To recover:

- A revision written but not posted: `mishka refresh` posts it, as does the next push to a source branch. It rebuilds the event from the body, so check the body first.
- No `release.opened`, or no revision 1: `mishka open <version> --resume` posts it.
- A body edited by hand: restore the manifest from the issue's edit history.

### `deployment.sha`

Mishka judges the commit the deployment was made for. A workflow that checks out a different ref deploys something Mishka never saw; that is the workflow author's responsibility, and #60's documentation says so.

### Handler, in `handlers/protection.ts`

- **`keyOf`.** Uses the open releases from `releasesFor` for the repo. With none, it returns the key `none:<repo>`, so the handler still answers. With several, it returns only the first key, so that exactly one answer is sent.
- **`handle`.**
  - Calls `load`.
  - When no release covers the deploy, or none changes the repo, rejects with "no open release covers this deploy".
  - When several releases list the repo, approves only if every one that changes the repo approves, and otherwise rejects with all their reasons. An unrelated meta repo can then hold up a deploy, but cannot approve one that a readable release rejects.
  - A meta repo that lists the repo but whose release `releasesFor` skips (refused, damaged, or two open) counts as a rejection: "an open release that lists this repo could not be read". `releasesForRepo` names what it skips through `onSkip`. A failed load sends nothing.
  - Sends the answer to `deployment_callback_url`: POST `{ environment_name, state, comment }` with the installation client. The URL must be exactly the run's `deployment_protection_rule` path of the payload's repo on `https://api.github.com`; only the run number is taken from it, and the client builds the request on its own API origin.
  - Doesn't post an event, because the answer is visible on the run.

  Nothing is sent on an error either. A failed answer is logged and left: the job keeps waiting, and a re-run asks again.

## Risks / Trade-offs

- [Command gates, such as a change-request check, are judged by their recorded result, not run at decision time] → Promote and #55 record them. A stale result means the job waits, never that it runs too early.
