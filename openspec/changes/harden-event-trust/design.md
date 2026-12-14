# Design

## Context

Event comments are parsed in `state/events.ts`. `trustFrom(config)` builds the trusted set and `IgnoredComment` carries ignored ones to `warnIgnored` in the CLI. The App passes its own bot login (`runtime.botLogin`). `release.owners` exists in the schema; the scaffold doesn't fill it.

## Goals / Non-Goals

**Goals:**

- An edited event is never believed, by the CLI or the App.
- The CLI and the App agree on whose events count when `release.bot` is set.

**Non-Goals:**

- See proposal.

## Decisions

1. **Edited test.** Treat a comment as edited when `updated_at !== created_at`. Mishka never edits its own event comments (it appends new ones), so this costs no real events. Add a `reason` (`untrusted-author` or `edited`) to `IgnoredComment`; `warnIgnored` words the warning by reason and names the comment URL.
2. **Bot login.** Add `release.bot`, a login ending in `[bot]` (its own zod type, since `login` rejects bots). `trustFrom` adds it. The App keeps trusting its own bot login as now; if `release.bot` is set and differs from the App's login, the App logs a warning once per load.
3. **init.** Write `release.owners: [<viewer login>]` using the login init already resolves for the default approver. If the login can't be read, write the placeholder and print a note to fill it in.

## Risks / Trade-offs

- [A legitimate edit by an owner, such as fixing a typo in a note] → The event is ignored and the warning says why; the owner posts it again.
- [Clock or API quirks where `updated_at` differs by a second on creation] → Check against real comment payloads in a test fixture; if GitHub ever sets them apart on creation, compare with a small tolerance instead.
