# Design

## Context

Doctor probes each permission with a cheap read and reports `ok`, `missing` or `unknown` (#23). The #19 adapter calls `GET /repos/{o}/{r}/deployments`.

## Goals / Non-Goals

**Goals:**

- Doctor fails whenever `sync` would fail for lack of access.

**Non-Goals:**

- See proposal.

## Decisions

Add a `Deployments: read` entry for service repos. It's probed with `GET /repos/{o}/{r}/deployments?per_page=1`: 200 means ok; 403 or 404 on a repo that is otherwise reachable means missing; anything else is unknown. Name and order it like the existing entries, and update the doctor docs that list the permissions.

## Risks / Trade-offs

- [An empty deployments list still returns 200] → That's correct: access is what's checked.
