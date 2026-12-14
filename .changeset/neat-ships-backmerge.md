---
'@mishka/core': minor
---

Post-release backmerge detection: `postReleaseBackmerge` checks that each changed repo's source branch contains the shipped SHA. For each that does not, it adds a manual item to a "Post-release backmerge" section of the release issue and posts `backmerge.required`.
