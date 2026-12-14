---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

Release tags: `tagShipped` tags each changed repo's final SHA with `release.id`, and `tagRevision` adds `-rc.<rev>` tags when `release.rc_tags` is on. `mishka open` has a new `tag-rc` operation that tags revision 1. A tag is never moved.
