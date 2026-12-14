# Design

## Context

`readEvents(comments)` and `readIssueEvents(client, issue)` (#26) return every event on the issue. `IssueComment.author` is the comment's login. Events have an optional `actor`, the human who triggered them, which the bot sets in App mode. `evaluateGates` (#44) takes events as given and leaves trust to the caller. Logins in `mishka.yml` may be written with or without `@` (as approvers are).

## Goals / Non-Goals

**Goals:**

- One trust rule, applied where events are read, so status, log, gates and close all agree.
- A forged comment changes nothing and is visible as a warning.

**Non-Goals:**

- See proposal.

## Decisions

### Config

`release.owners: z.array(login).optional()`, where a login is text with an optional leading `@`. `normalizeLogin` strips the `@` and lowercases (GitHub logins are case-insensitive). The validate warning is added to the loader's warnings.

### Trust, in `state/events.ts`

```ts
export interface EventTrust {
  /** The App's bot login, e.g. "mishka[bot]"; App mode only. */
  bot?: string;
  /** Normalised release owners. */
  owners: readonly string[];
}
export interface ReadEvents { events: AuditEvent[]; ignored: { url: string; author: string }[] }
```

`trustFrom(config, { bot? })` builds it. `readEvents(comments, trust)` and `readIssueEvents(client, issue, trust)` return `ReadEvents`. A comment counts when its normalised author is the bot or an owner. A comment from anyone else is checked only for whether it starts with an event header. If it does, it goes to `ignored` without being parsed, so a forged damaged header can't throw either.

Callers print each ignored comment as a warning on stderr: "Ignored an audit event posted by @x, who is not a release owner: <url>".

### Waivers, in `gates/evaluate.ts`

`EvaluateGatesOptions` gains `trust: EventTrust`. Along with the events, it receives each event's comment author, so the events list becomes `{ event, author }[]`. A `gate.waived` counts only when its author is an owner, or when its author is the bot and its `actor` is an owner. Otherwise it's skipped, and the gate's summary notes "waiver by @x ignored: not a release owner".

### Writing guard, in the CLI

A shared `requireOwner(client, config)` calls `viewerLogin` and exits 1 with "@x is not in release.owners in mishka.yml, so events it posts would be ignored. Add it there first." It runs before any write in self-managed commands that post events. Today that's none of the merged commands; #37, #39–#48 call it. A test covers the helper.

### Bot login

The CLI uses no bot. App mode (#52–#58) passes the App's slug as `<slug>[bot]`.

## Risks / Trade-offs

- [A release run by someone new silently loses events] → The writing guard stops them before they post, with the fix.
- [Owners missing means nothing is trusted in self-managed mode] → validate warns, and the writing guard explains it.
