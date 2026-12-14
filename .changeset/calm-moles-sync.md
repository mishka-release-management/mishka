---
'@mishka-release/core': minor
---

Deploy sync: `syncDeploys` records each deploy run since the release opened as `deploy.run`, posts `deploy.mismatch` for a SHA outside the manifest, and ticks and warns the Deploy checklist. Adds `listWorkflowRunsSince`; `DeployView` repo items gain `ticked` and `warning`, and `buildDeployView` takes each item's state.
