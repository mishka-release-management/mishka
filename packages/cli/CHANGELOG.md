# @mishka-release/cli

## 0.1.0-next.0

### Minor Changes

- 194cbb3: Add `mishka open <version>`, with `--dry-run`, `--resume` and `--json`.
- b25b8fd: Add `mishka close` and `mishka cancel --reason <text>`.
- 47baff4: Add `mishka app create`: register your organization's Mishka GitHub App through GitHub's manifest flow and save the App ID, private key and webhook secret to a `.env` only you can read.
- 78e4ea8: Add `mishka init`, which writes a version 1 `mishka.yml`, can create the meta repo and tags it `mishka-releases`.
- 4d038be: Add `mishka refresh`.
- d52b667: Add `mishka sync`, with `--version` and `--json`.
- c4ab6f1: Add `mishka doctor` for token mode, which checks the token against the meta repo and every service repo in `mishka.yml`, names each missing permission and unreachable repo, and changes nothing in GitHub.
- dc752b1: Add `mishka doctor --app`, which checks the GitHub App's installation on the meta repo and every service repo.
- 6896aee: Add `mishka promote <env>` and `mishka waive <gate> --reason <text>`.
- a80d0a5: **Breaking:** hook commands are now defined only in the meta repo. `mishka.yml` takes a top-level `prechecks` list (`id`, `type: command`, `run`, `label`, and optional `timeout` and `repos`), and `.mishka.yml`'s `prechecks` is now a list of those IDs. A command in `.mishka.yml` is a config error that says to move it, and so is an unknown ID. A precheck runs for the repos in its `repos` and for any repo that lists its ID.
  
  `mishka open --dry-run` adds `commands`: each command that opening will run, with the repos it runs for. `mishka hook test` reads only `mishka.yml`, finds a precheck by its `id`, and must be run from the meta repo. `mishka init` shows a commented example.
  
  In `@mishka-release/core`, `ResolvedRepo.prechecks` holds the central precheck objects, and `ReleasePlan.hooks` is now one entry per command (`{ id, label, run, repos }`). `releasesForRepo` skips, and logs, a release train whose service repo still has a command in `.mishka.yml`.
- 3982f5f: Two gates in one environment that end up with the same ID, such as two sign-offs with no `id`, now fail validation at the second gate, with a hint to give one an explicit `id`. Before, the config validated and then every read of the environment threw. `mishka init` also checks repo short names against the same rule, asks again on a bad name, and fails with the same message when `--repo` gives one.
- 796e3ba: Add `mishka hook test <name>`: run a command hook from `.mishka.yml` or `mishka.yml` with sample input from the local checkout, or with `--input <file>` byte for byte, and check its output against the hook contract.
- 0a89101: Accept sign-offs from team approvers (`@org/team`). The CLI and the App look up whether the person who ticked a sign-off is an active member of the team, and `mishka doctor` reports a missing organization "Members: read" permission. The App manifest now asks for `members: read`.
- 815564b: Add `mishka validate`, which checks `mishka.yml` and each repo's `.mishka.yml`, that every repository can be reached and that its source and target branches exist, and reports every problem in one run.
- c859245: Audit events are now read only from trusted authors: the release owners in the new `release.owners` key of `mishka.yml`, and in App mode the App's bot. Without `release.owners`, `mishka status` and `mishka log` ignore every event and warn about each one, and `mishka validate` warns that the key is missing. Only owners can waive a gate.
  
  In `@mishka-release/core`, `readEvents` and `readIssueEvents` take an `EventTrust` and return `{ events, ignored }`, `evaluateGates` takes each event with its author plus the trust, and `releaseStatus` returns `{ status, ignored }`.
- 227132b: Release tags: `tagShipped` tags each changed repo's final SHA with `release.id`, and `tagRevision` adds `-rc.<rev>` tags when `release.rc_tags` is on. `mishka open` has a new `tag-rc` operation that tags revision 1. A tag is never moved.
- 9318251: Publish as `@mishka-release/core`, `@mishka-release/cli` and `@mishka-release/app` (previously the unpublished `@mishka/*`), on the `next` and `latest` channels with provenance. The CLI's command is still `mishka`. Install it with `npm i -g @mishka-release/cli@next`.
- 98edbd3: Release commands that write (`open`, `refresh`, `sync`, `promote`, `waive`, `close`, `cancel`) now require the meta repo checkout to match its default branch on GitHub: on that branch, at its head, with no tracked file edited. `--dry-run`, `status` and `log` warn instead. `--allow-unreviewed-config` overrides the check and notes it in the events posted.
- ba7c69c: Audit events are no longer believed once their comment was edited: `readEvents` ignores them and each `IgnoredComment` now has a `reason` of `untrusted-author` or `edited`, which the CLI and the App word their warnings by. `mishka.yml` accepts `release.bot`, the App's login ending in `[bot]`, which the CLI trusts too; the App warns when it differs from its own login. `mishka init` writes `release.owners` with your login, or the `@your-handle` placeholder and a note when it cannot read it.
- fe4c395: Add `mishka status` and `mishka log`, which show the open release and list its audit events, each with `--json`.

### Patch Changes

- e10be21: `mishka doctor` now checks Deployments read on every service repo, which `sync` needs to tell which environment a run deployed to.
- 8ec7031: Every git call now runs the git found on `PATH` by its absolute path, with `git -C <dir>` and a working directory outside the checkout, so a `git.exe` planted in a checkout is never run on Windows. New `gitExec` helper in core; `runGit`, the checkout comparison and the `.env` ignore check use it.
- Updated dependencies [194cbb3]
- Updated dependencies [e1be66d]
- Updated dependencies [6896aee]
- Updated dependencies [2dff16e]
- Updated dependencies [7fb36f7]
- Updated dependencies [78e4ea8]
- Updated dependencies [4a285d1]
- Updated dependencies [acc1730]
- Updated dependencies [ea25e6b]
- Updated dependencies [fa54a25]
- Updated dependencies [283bf9a]
- Updated dependencies [bf3837f]
- Updated dependencies [dc752b1]
- Updated dependencies [d52b667]
- Updated dependencies [c4ab6f1]
- Updated dependencies [e10be21]
- Updated dependencies [4d038be]
- Updated dependencies [bca1dc8]
- Updated dependencies [1f7dca8]
- Updated dependencies [cd2a2c7]
- Updated dependencies [a80d0a5]
- Updated dependencies [12ddbe1]
- Updated dependencies [a83d8ff]
- Updated dependencies [3982f5f]
- Updated dependencies [8cf55b4]
- Updated dependencies [e3abd6e]
- Updated dependencies [796e3ba]
- Updated dependencies [2b43b5e]
- Updated dependencies [396349b]
- Updated dependencies [08d73f8]
- Updated dependencies [8b64042]
- Updated dependencies [dff7392]
- Updated dependencies [82e93e7]
- Updated dependencies [b32b153]
- Updated dependencies [0a89101]
- Updated dependencies [496dd0d]
- Updated dependencies [47baff4]
- Updated dependencies [53509ff]
- Updated dependencies [815564b]
- Updated dependencies [4181544]
- Updated dependencies [b29fd0c]
- Updated dependencies [b8b4245]
- Updated dependencies [c859245]
- Updated dependencies [b25b8fd]
- Updated dependencies [227132b]
- Updated dependencies [a00e04a]
- Updated dependencies [8118b79]
- Updated dependencies [9318251]
- Updated dependencies [98edbd3]
- Updated dependencies [8ec7031]
- Updated dependencies [ba7c69c]
- Updated dependencies [41a792c]
- Updated dependencies [a4173fa]
- Updated dependencies [fe4c395]
- Updated dependencies [9e569cb]
- Updated dependencies [f4a180c]
  - @mishka-release/core@0.1.0-next.0
