---
'@mishka-release/core': minor
---

For unattended runs: `syncDeploys` takes no `actor` when no person asked, and a `signal` that stops it from writing; `updateIssueGuarded` and `updateIssueBody` take a `signal` too; `findOpenRelease` can pick a release by its issue `number`.
