---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

Add `mishka doctor` for token mode, which checks the token against the meta repo and every service repo in `mishka.yml`, names each missing permission and unreachable repo, and changes nothing in GitHub.
