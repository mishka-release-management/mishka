---
'@mishka-release/app': minor
'@mishka-release/core': minor
---

The App answers `deployment_protection_rule` requests: a held deploy job is approved only for the manifest SHA of a changed repo in an open release, to the release's current environment or an earlier one, once every gate before it has passed or been waived for the manifest's revision. The manifest SHA must also be what the trusted events record, and every open release that changes the repo must allow the deploy. Otherwise it is rejected with the reason. On an error nothing is sent, and the job stays waiting.

`@mishka-release/core` adds `protectionDecision` and `protectionRecord`, and `releasesForRepo` takes `onSkip`.
