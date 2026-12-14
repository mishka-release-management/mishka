---
'@mishka/core': minor
---

Post-release backmerge detection: `postReleaseBackmerge` checks that each changed repo's source branch has what its target branch has, and still contains the shipped SHA. Where it does not, it adds a manual item to a "Post-release backmerge" section of the release issue and posts `backmerge.required`.
