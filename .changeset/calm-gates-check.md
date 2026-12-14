---
'@mishka-release/core': minor
---

Add `checkAppInstallations`, which checks that the App is installed on each repository with every permission and event it needs. The App's private key may now be surrounded by one pair of quotes, as `docker run --env-file` passes it.
