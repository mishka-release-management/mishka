---
'@mishka/core': minor
'@mishka/cli': patch
---

Every git call now runs the git found on `PATH` by its absolute path, with `git -C <dir>` and a working directory outside the checkout, so a `git.exe` planted in a checkout is never run on Windows. New `gitExec` helper in core; `runGit`, the checkout comparison and the `.env` ignore check use it.
