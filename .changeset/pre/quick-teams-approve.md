---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

Accept sign-offs from team approvers (`@org/team`). The CLI and the App look up whether the person who ticked a sign-off is an active member of the team, and `mishka doctor` reports a missing organization "Members: read" permission. The App manifest now asks for `members: read`.
