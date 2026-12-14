---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

Audit events are now read only from trusted authors: the release owners in the new `release.owners` key of `mishka.yml`, and in App mode the App's bot. Without `release.owners`, `mishka status` and `mishka log` ignore every event and warn about each one, and `mishka validate` warns that the key is missing. Only owners can waive a gate.

In `@mishka-release/core`, `readEvents` and `readIssueEvents` take an `EventTrust` and return `{ events, ignored }`, `evaluateGates` takes each event with its author plus the trust, and `releaseStatus` returns `{ status, ignored }`.
