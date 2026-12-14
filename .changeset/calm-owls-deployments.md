---
'@mishka/core': patch
'@mishka/cli': patch
---

`mishka doctor` now checks Deployments read on every service repo, which `sync` needs to tell which environment a run deployed to.
