---
'@mishka-release/core': minor
---

Add meta repo discovery: `createMetaRepoIndex` treats every installed repo with a root `mishka.yml` as a meta repo, and `releasesForRepo` returns the open release of each one that lists a service repo.
