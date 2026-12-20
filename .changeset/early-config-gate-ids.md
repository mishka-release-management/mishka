---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

Two gates in one environment that end up with the same ID, such as two sign-offs with no `id`, now fail validation at the second gate, with a hint to give one an explicit `id`. Before, the config validated and then every read of the environment threw. `mishka init` also checks repo short names against the same rule, asks again on a bad name, and fails with the same message when `--repo` gives one.
