---
'@mishka-release/core': minor
---

Post-release backmerge detection: `postReleaseBackmerge` checks that each repo's source branch has what its target branch has, and that each changed repo's still contains the shipped SHA. Where one does not, it adds a manual item to a "Post-release backmerge" section of the release issue and posts `backmerge.required`.
