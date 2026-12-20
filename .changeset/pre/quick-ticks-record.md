---
'@mishka-release/core': minor
'@mishka-release/app': minor
---

The App records an environment's passed gates (`gate.passed`) as soon as a release issue is edited, and again from the scheduled reconcile, ignoring its own edits. It records nothing when the issue's manifest or version differs from the release's trusted events. With hooks on, a command gate that has not passed runs again on each such edit and reconcile once every sign-off is in, and its pass counts for the rest of the manifest revision. Core gains `recordPassedGates`.
