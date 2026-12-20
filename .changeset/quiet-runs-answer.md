---
'@mishka-release/core': minor
'@mishka-release/app': minor
---

Reconcile answers deploy jobs that are still waiting on Mishka's protection rule, so a request missed during a restart is no longer left waiting. It answers them through the same decision as the webhook handler. (#148)
