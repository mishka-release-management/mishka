---
'@mishka-release/core': minor
---

Repo and environment names in `mishka.yml` may now use only letters, digits, `.`, `_` and `-`, because they become parts of section and item IDs. Any other name fails validation, where before it passed and then made every render throw.
