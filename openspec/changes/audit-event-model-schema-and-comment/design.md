# Design

## Context

The MVP spec fixes the comment shape:

```markdown
<!-- mishka:event {"v":1,"type":"deploy.run","repo":"api","run_id":123456,"sha":"def456","conclusion":"success","at":"2026-12-10T14:02:00Z"} -->
**api** deployed `def456` to uat: [run 123456](https://github.com/acme/api/actions/runs/123456) succeeded.
```

and the payload of each type (MVP spec, "Audit events" table). The issues adapter (#20) lists comments as `IssueComment { id, author, body, createdAt, url }`, oldest first, and has no way to edit or delete one. The spec puts this under `core/state/`.

## Goals / Non-Goals

**Goals:**

- One model for all nine event types, with a published JSON Schema.
- Comments that read well on their own in GitHub.
- Reading events back with no false positives from human comments.

**Non-Goals:**

- Posting, or choosing when to emit (#37 onward).
- Corrections and author checks (see proposal).

## Decisions

### Model, in `packages/core/src/state/events.ts`

A zod discriminated union `AuditEventV1` on `type`. Every event has `v: 1`, `type`, `at` (ISO 8601 timestamp) and an optional `actor` (the GitHub login of the person who triggered it; in App mode the bot posts, so this records the human). The rest, from the MVP spec's table:

| Type | Fields |
| --- | --- |
| `release.opened` | `version`, `release_id`, `environments: string[]`, `repos: string[]` |
| `manifest.revised` | `rev`, `repos: { repo, old_sha: string \| null, new_sha, compare_url? }[]` |
| `precheck.result` | `repo`, `check`, `status: "pass" \| "fail" \| "warn" \| "manual"`, `summary` |
| `deploy.run` | `repo`, `environment`, `run_id`, `run_url`, `sha`, `conclusion` |
| `deploy.mismatch` | `repo`, `environment`, `deployed_sha`, `manifest_sha` |
| `gate.passed` | `gate`, `environment`, `reason?` |
| `gate.waived` | `gate`, `environment`, `reason` (required: a waiver must say why) |
| `tag.created` | `repo`, `tag`, `sha` |
| `backmerge.required` | `repo`, `commits: string[]` (SHAs missing from the source branch) |

`repo` is the repo's `name` from `mishka.yml`. `old_sha` is `null` in rev 1, where there is no earlier SHA. `precheck.result` statuses match the hook contract's. Objects are strict, so a typo in a field fails validation.

### Rendering

`renderEventComment(event): string` validates the event, then returns the header line and the sentences. Each type has one small function that writes the prose, for example:

- `release.opened`: "Release **1.4.0** opened for api, web and worker, going through uat and prod."
- `gate.waived`: "@alice waived gate **cr-approved** in prod: hotfix approved by phone."
- `backmerge.required`: "**api** needs a backmerge: 3 commits are missing from `develop`."

SHAs show as their first 7 characters in code spans; the header keeps them whole. Links come only from URLs in the event (`run_url`, `compare_url`), so rendering needs no client.

### Header format and escaping

The header is the comment's first line: `<!-- mishka:event {json} -->`. As in the manifest (#25), `<` and `>` in the JSON are written as `\u003c` and `\u003e`, so free text such as a waiver reason can never end the comment early.

### Reading back

- `parseEventComment(comment: IssueComment): AuditEvent | null` returns `null` when the body does not start with `<!-- mishka:event `, so a human comment that quotes a header partway through is ignored. A body that starts with it but has invalid JSON, or fails the schema, throws `AuditEventCorruptError` with the comment's URL.
- `readEvents(comments: IssueComment[]): AuditEvent[]` keeps input order, which is posting order because the adapter lists oldest first.
- `readIssueEvents(client, issue: IssueRef)` is a convenience that calls the adapter's `listComments` and then `readEvents`.

### Published schema

`generate-schemas.ts` also writes `schemas/audit-event.schema.json` with `z.toJSONSchema`, and the existing schema test checks it matches the zod model, the same way the config schemas are checked.

## Risks / Trade-offs

- [A damaged header stops every read] → Loud is right for an audit trail; the error names the comment so a maintainer can fix it.
- [Anyone who can comment can post a fake header] → Out of scope here; App mode will only trust events posted by the bot.
- [Nine types will grow] → New types are added to the union; `v` covers incompatible changes.
