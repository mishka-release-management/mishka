---
'@mishka-release/cli': minor
'@mishka-release/core': minor
---

Release commands that write (`open`, `refresh`, `sync`, `promote`, `waive`, `close`, `cancel`) now require the meta repo checkout to match its default branch on GitHub: on that branch, at its head, with no tracked file edited. `--dry-run`, `status` and `log` warn instead. `--allow-unreviewed-config` overrides the check and notes it in the events posted.
