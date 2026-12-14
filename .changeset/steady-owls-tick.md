---
'@mishka-release/core': minor
---

Keep people's ticked checkboxes across re-renders. Checkbox lines carry a hidden item marker, `rerenderSection` restores the ticks of unchanged items, and a new `checklist.changed` audit event records each tick that was reset or removed. Checkbox items in the views now need an `id` and a `fact`.
