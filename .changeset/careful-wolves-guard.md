---
'@mishka-release/core': minor
---

Never overwrite an edit a person made a moment ago. `updateIssueGuarded` changes an issue body from a fresh read, retries once on a conflict, then fails with `IssueConflictError`, and posts audit events only after the body is written. `updateIssueBody` takes an optional `expectedBody`, which guards on the body text instead of `updated_at`.
