---
'@mishka-release/core': minor
---

Add the built-in `backmerge` precheck: commits on the target branch that the source is missing are listed as a manual "Backmerge required" item and posted as a `backmerge.required` event.

An `@name` in an event's data no longer notifies anyone from the event comment.
