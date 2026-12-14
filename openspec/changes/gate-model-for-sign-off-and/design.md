# Design

## Context

`mishka.yml` gives each environment `gates: [{ type: "signoff", id?, approvers }, { type: "command", id?, run, label, timeout? }]`, where `id` is kebab-case. #33's `runHook` runs a command with `stage: "gate"`. #38 gives item markers with fingerprints, `readItems`, and resets ticks when the fact changes. #26's events include `gate.passed { gate, environment, reason? }`, `gate.waived` and `manifest.revised`. #28's escape neutralises `@` in values, so rendered approvers don't notify anyone.

GitHub doesn't record who ticked a checkbox, but it keeps every saved version of an issue body with its editor. I checked this on this repo's PRs: GraphQL `userContentEdits` lists versions newest first, and each node's `diff` field holds the full body of that version, not a diff. The first node equals the current body.

## Goals / Non-Goals

**Goals:**

- One evaluator for CLI, App and protection rule, driven only by config, the issue body, its edit history and its events.
- Sign-offs tied to the exact SHAs being signed off.

**Non-Goals:**

- Commands, teams, protection rules (see proposal).

## Decisions

### Gate IDs, in `packages/core/src/gates/model.ts`

`gateId(gate)` is the configured `id`, otherwise `signoff` for a sign-off gate and the kebab-case label for a command gate. Two gates with the same ID in one environment make `gatesFor(config, environment)` throw an error naming both. Sign-off items are `gate:<environment>:<gate-id>`.

### Rendering

`GatesView = { environments: { name, gates: ({ kind: "signoff", id, item, fact, approvers: string[] } | { kind: "command", id, label, status?: "passed" | "failed" | "waived", summary? })[] }[] }`. The release layout gains one `gates:<environment>` section per environment, after `release:repos`. `buildGatesView(config, manifest, results)` in `render/gates.ts` builds the view, so that the box and the evaluator use the same item ID and fact. A sign-off renders as `- [ ] <item marker> Sign-off by @blaise or @po-handle`, with the `@` neutralised by #28's escape. A command gate renders as `- **Change request approved:** passed: CR-123 approved` (or "not checked yet").

The sign-off item's fact is the environment name plus every manifest repo's SHA, in order. A new manifest revision that moves any SHA changes the fingerprint, and #38's merge unticks the box and records it. Signing off is always for specific code.

### Who ticked, in `packages/core/src/gates/attribution.ts`

`tickersFromEditHistory(client, issue): Promise<(itemId: string, fingerprint: string) => string | undefined>` pages through `userContentEdits` (100 per page) once. Walking from newest to oldest version, it finds the newest version where the item is ticked and the version before it isn't (or doesn't have the item). The editor of that version is who ticked it. An item that isn't ticked now has no ticker. A version with no editor, such as a deleted account, gives `undefined`, which never matches an approver.

"Ticked" means ticked with that fingerprint, so editing the marker of a ticked box counts as ticking it. These also give `undefined`: a deleted revision or damaged markers met before the unticked version (skipping it would credit whoever saved next), and a box ticked in the oldest version.

The App will supply the same function from the `issues.edited` webhook's sender (M5). The evaluator only sees the function.

### Evaluation, in `packages/core/src/gates/evaluate.ts`

`evaluateGates({ config, environment, manifest, body, events, tickerOf, runCommandGate, at }) → { gates: GateState[]; events: AuditEvent[] }`

- **Current revision.** Only events after the latest `manifest.revised` count. If its `rev` (1 when there is none) differs from the manifest's, the record was half written and no event counts.
- **Waived.** A `gate.waived` for this gate and environment in the current revision makes it `waived`.
- **Sign-off.** The item must be ticked in `body` with the current fingerprint, and `tickerOf(item)` must be one of the approvers (case-insensitive, `@` stripped). Then it's `passed`. Ticked by anyone else, it stays `open`, and the result includes a `signoff.ignored { gate, environment, by }` event, unless the current revision already has one for the same gate and person.
- **Command.** Already passed in this revision: `passed`, and the hook isn't run again. Otherwise `runCommandGate(gate)` runs the hook (the caller passes #33's `runHook` with `stage: "gate"`). `pass` makes it `passed`. Anything else leaves it `open` with the summary.
- **Recording.** A gate that becomes `passed` with no `gate.passed` in the current revision produces `gate.passed { gate, environment, reason }`, with the hook summary or "signed off by @login" as `reason`, and `actor` set to the approver for a sign-off.

The function writes nothing; the caller renders, writes with #41's guard, and posts the events.

### Event

`signoff.ignored { gate, environment, by }` is added to #26's union. Prose: "@‍someone-else ticked the **signoff** box for uat, but is not an approver; the gate stays open." The `@` in the prose is neutralised the same way. The schema regenerates.

## Risks / Trade-offs

- [Edit history is the only record of who ticked] → It's GitHub's own record and can't be edited by users. A person with admin rights can delete edit history; then the ticker is unknown and the gate stays open, which fails safe.
- [One extra GraphQL query per evaluation] → Paged at 100 versions; a release issue rarely has more than a few hundred edits.
- [Team approvers never match yet] → Documented. A follow-up issue adds teams before the MVP ships.
