---
'@mishka-release/core': minor
---

Add `refreshRelease`: it records moved source branches as a new manifest revision, checks those repos again, renders the gates and Deploy checklists for the new SHAs and tags the release candidate, and writes nothing when run again. Prechecks and Testing sections now carry a hidden marker with the SHA they are about. A Testing list that has to be cut now drops its oldest pull requests first and keeps those added mid-release.
