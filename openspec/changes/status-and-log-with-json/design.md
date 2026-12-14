# Design

## Context

#37 will create the parent issue "Release <version>" in the meta repo, labelled `release` plus any `release.issue_labels` from `mishka.yml`, with the manifest block (#25) in its body. #26's `readIssueEvents` lists events oldest first. #44's `evaluateGates` takes injected `tickerOf` and `runCommandGate`, and `tickersFromEditHistory` builds `tickerOf` from the issue's edit history. The CLI finds the meta repo from the `origin` remote (#23's doctor does the same).

## Goals / Non-Goals

**Goals:**

- One function to find the release, for every later command.
- Status and log that never write and never run hooks.

**Non-Goals:**

- See proposal.

## Decisions

### Finding the release, in `packages/core/src/release/find.ts`

`findOpenRelease(client, metaRepo, { version? }): Promise<{ issue: Issue; manifest: Manifest; version: string }>` lists open issues with the `release` label (paginated) and keeps those whose body holds a manifest (`parseManifest`; a corrupt one throws as usual). The version comes from the title, "Release <version>". With `version`, it returns that one or throws "No open release <version>". Without it, none throws `NoOpenReleaseError` ("No release is open in acme/meta"), and two or more throw an error listing the versions and asking for `--version`. Both errors are exit 1.

### Status, in `packages/core/src/release/status.ts`

`releaseStatus(client, config, release): Promise<ReleaseStatus>`:

- `version`, `issue: { number, url }`, `environment` (`manifest.env`), `rev`, `repos: { name, sha, status }[]`.
- `environments: { name, current: boolean, gates: { id, type, status, summary?, owners: string[] }[] }[]`, from `evaluateGates` for each environment. `tickerOf` comes from `tickersFromEditHistory` (one GraphQL query for all environments). `runCommandGate` never runs anything: it returns `{ status: "manual", summary: "not checked" }`, so a command gate with no `gate.passed` in this revision shows as open and "not checked". Events the evaluator returns are discarded.
- `owners`: a sign-off gate's approvers; for a command gate, its label.

`ReleaseStatusV1` is a zod schema with `v: 1`. `generate-schemas.ts` writes `schemas/status.schema.json`, and the schema test covers it.

### `mishka status`

Reads `mishka.yml` locally and finds the meta repo from `origin`, as `doctor` does. Options: `--version`, `--json`. Lines output:

```text
Release 1.4.0 (acme/meta#42) — in prod, manifest rev 2
  api     def4567  changed
  worker  9ab1c2d  unchanged
uat: all gates passed
prod: 1 open gate
  ✗ signoff  open  owners: @blaise, @po-handle
```

`--json` prints the `ReleaseStatus`. Exit 0 whether or not gates are open: status reports, it doesn't judge.

### `mishka log`

Options: `--version`, `--type <type>` (repeatable, checked against the event type list, so a typo is exit 1 with the valid types), `--json`. Each line is `<at>  <type>  <prose>`, where the prose is #26's visible text with markdown emphasis and links reduced to plain text. `--json` prints the events array. Oldest first, as posted.

## Risks / Trade-offs

- [Status on a big release makes several calls (issues, comments, edit history)] → All reads, bounded by the call budget (#16), which reports them.
- [Releases found by label] → A person removing the label hides the release; status then says none is open, which points them at the cause.
