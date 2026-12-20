---
'@mishka-release/core': minor
---

Add environment gates: `gatesFor` and `evaluateGates` decide from the release record whether each sign-off and command gate passed, with sign-offs attributed from the issue's edit history. The release issue gets a gates section per environment (`ReleaseView.gates`, built by `buildGatesView`), and audit events gain `signoff.ignored`.
