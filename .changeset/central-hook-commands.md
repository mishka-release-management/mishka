---
'@mishka-release/core': minor
'@mishka-release/cli': minor
---

**Breaking:** hook commands are now defined only in the meta repo. `mishka.yml` takes a top-level `prechecks` list (`id`, `type: command`, `run`, `label`, and optional `timeout` and `repos`), and `.mishka.yml`'s `prechecks` is now a list of those IDs. A command in `.mishka.yml` is a config error that says to move it, and so is an unknown ID. A precheck runs for the repos in its `repos` and for any repo that lists its ID.

`mishka open --dry-run` adds `commands`: each command that opening will run, with the repos it runs for. `mishka hook test` reads only `mishka.yml`, finds a precheck by its `id`, and must be run from the meta repo. `mishka init` shows a commented example.

In `@mishka-release/core`, `ResolvedRepo.prechecks` holds the central precheck objects, and `ReleasePlan.hooks` is now one entry per command (`{ id, label, run, repos }`). `releasesForRepo` skips, and logs, a release train whose service repo still has a command in `.mishka.yml`.
