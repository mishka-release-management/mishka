---
'@mishka-release/core': minor
'@mishka-release/app': minor
---

A handler that times out can no longer write: `GitHubClient.withSignal(signal)` refuses writes once the signal is aborted, and the release operations that take a `signal` use it. The App looks up the releases of every delivery at once, so a slow lookup delays only the releases it names.
