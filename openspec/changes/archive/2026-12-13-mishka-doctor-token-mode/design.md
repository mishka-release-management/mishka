# Design

## Context

GitHub has no API that lists a token's permissions for a repo. Classic tokens and `gh`'s OAuth tokens report their scopes in the `X-OAuth-Scopes` response header. Fine-grained tokens report nothing; the only signal is whether a request is allowed. `GET /repos/{owner}/{repo}` returns the user's role (`permissions.push` and so on), not what the token itself may do.

## Goals / Non-Goals

**Goals:**

- Name every missing permission, per repo, for classic and fine-grained tokens.
- Make no change in GitHub while checking.

**Non-Goals:**

- App installation checks (#60).

## Decisions

### Required permissions table in core

`packages/core/src/github/permissions.ts` holds the table from the spec's GitHub App section, narrowed to token mode:

| Repo | Permission | Why |
|---|---|---|
| meta | Issues: write | release issue, sub-issues, audit comments |
| meta | Contents: read | read `mishka.yml` |
| service | Contents: write | compare, read `.mishka.yml`, create tags |
| service | Pull requests: read | testing inventory |
| service | Actions: read | deploy runs |

Deployments are only written in App mode, so they're not checked here.

### Two ways to check, chosen per token

- **Classic and OAuth tokens** (the `X-OAuth-Scopes` header is present): `repo` covers every row. Without it, `public_repo` covers public repos only. The repo's `permissions` from `GET /repos` then confirm the user's role allows writing (`push: true`).
- **Fine-grained tokens and anything else** (no scopes header): read permissions are probed with one read each (`GET /issues?per_page=1`, `GET /pulls?per_page=1`, `GET /actions/runs?per_page=1`, `GET /contents/`). Write permissions are probed with a request that GitHub always rejects as invalid. With the permission, GitHub returns 422 for the invalid body; without it, 403. Nothing is created either way:
  - Issues write: `POST /repos/{owner}/{repo}/issues` with an empty body (no `title`).
  - Contents write: `POST /repos/{owner}/{repo}/git/refs` with `ref: "refs/heads/"` and no `sha`.

Alternative considered: reporting write permissions as "can't verify" for fine-grained tokens. Rejected, because the issue's main scenario is exactly that case.

### Never writing

Every probe body is invalid by construction, which a unit test pins down: each probe's recorded request must be missing its endpoint's required field. A test also asserts that, across a full healthy run, no response was a 2xx to a non-GET request.

### Output and exit codes

The CLI prints a table grouped by repo, with OK or MISSING per permission, then the token's login and type. Any MISSING or unreachable repo exits 1. A missing token exits 2, as in #16.

### Settled during the build

- The meta repo is the `origin` remote of the directory that holds `mishka.yml`, as in `mishka init`. Without one, doctor exits 1 and says so.
- Doctor reads and parses `mishka.yml` only. It does not call `validateSetup`, which also checks branches and `.mishka.yml` files.
- Only the permissions in the table are probed, so no read of issues is sent. The scopes header and the login come from one `GET /user`.
- A token with no scope can read a public repository, so read rows there are OK.
- An empty repository answers 404 to the contents probe; that counts as readable.

## Risks / Trade-offs

- [If GitHub ever accepted one of the invalid bodies, a probe would write] → The bodies omit fields GitHub documents as required, and the test pins that down. Doctor stays read-only by design.
- [The 422 vs 403 behavior isn't a documented contract] → If GitHub returns something else, doctor reports the permission as "unknown" with the status code instead of guessing OK.
