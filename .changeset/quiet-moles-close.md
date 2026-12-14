---
'@mishka-release/core': minor
---

Add `closeRelease` and `cancelRelease`, the `release.closed` and `release.cancelled` audit events and the `closeIssue` adapter. Closing tags the shipped SHAs only after every gate of the last environment has passed and each changed repo's last deploy there is a successful run of its manifest SHA. A repo with no deploy workflow is verified by a release owner's tick on its Deploy item, and a release with tags cannot be cancelled.
