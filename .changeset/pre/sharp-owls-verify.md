---
'@mishka-release/core': minor
'@mishka-release/cli': minor
'@mishka-release/app': minor
---

Audit events are no longer believed once their comment was edited: `readEvents` ignores them and each `IgnoredComment` now has a `reason` of `untrusted-author` or `edited`, which the CLI and the App word their warnings by. `mishka.yml` accepts `release.bot`, the App's login ending in `[bot]`, which the CLI trusts too; the App warns when it differs from its own login. `mishka init` writes `release.owners` with your login, or the `@your-handle` placeholder and a note when it cannot read it.
