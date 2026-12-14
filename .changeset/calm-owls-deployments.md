---
'@mishka-release/core': patch
'@mishka-release/cli': patch
---

`mishka doctor` now checks Deployments read on every service repo, which `sync` needs to tell which environment a run deployed to.
