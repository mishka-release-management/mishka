---
'@mishka/core': minor
---

Add `closeRelease` and `cancelRelease`, the `release.closed` and `release.cancelled` audit events and the `closeIssue` adapter. Closing tags the shipped SHAs only after every gate of the last environment has passed and each changed repo's last deploy there is a successful run of its manifest SHA.
