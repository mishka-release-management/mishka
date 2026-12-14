# Design

## Context

`evaluate.ts` matches approvers by login and notes "team approvers are not supported yet". Evaluation is synchronous today.

## Goals / Non-Goals

**Goals:**

- Team approvers work in the CLI and the App with the same result.

**Non-Goals:**

- See proposal.

## Decisions

1. Before evaluating, collect the team approvers in the config and resolve `GET /orgs/{org}/teams/{team_slug}/memberships/{username}` for each signer who isn't a direct approver (state `active` counts). Pass the result into the synchronous evaluator as a `teamMembers` lookup, so `evaluate` stays pure.
2. If membership can't be read (403/404), the sign-off doesn't count and the verdict says why, instead of the current "not supported" note.
3. Doctor: when any approver is a team, probe one membership read and report "Members: read" (org) as missing on 403. In App mode, the manifest needs `members: read`; add it and note it in the auth doc's open questions.

## Risks / Trade-offs

- [Extra calls per evaluation] → Only for signers not already matched, cached for the evaluation.
