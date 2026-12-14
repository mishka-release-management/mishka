---
'@mishka-release/app': minor
---

A completed deploy workflow run now records its deploys at once: `mishka-app` handles `workflow_run` `completed` by syncing each open release that deploys the repo with that workflow. Adds the runtime the other handlers share (`createRuntime`, `keyFor`, `parseKey`).
