# Proposal

Issue: #157

## Why

Mishka coordinates releases across separate repositories, so trying it, demoing it and testing it end to end all need a real poly-repo org: a meta repo and several service repos, each with its own history, CI, environments and Mishka config. Today that org is set up by hand (#13) and its reset script (#24) does not exist. One command should stand up the sandbox in any empty org, put it back to a known state, and show what it would do before doing it. It serves our own end-to-end tests (#50, #61, #65), demos (#63), and a walkthrough that a potential user runs in their own org.

## What Changes

- Add `mishka sandbox init <org>`. In an organization the user created and administers, it creates the public repos `demo-meta`, `demo-api`, `demo-web` and `demo-worker`, each with its own history, stack, CI workflow, `deploy.yml` workflow, `uat` and `prod` environments, a ruleset on `main`, and Actions allowed to create and approve pull requests. It gives the org a "Mishka sandbox" Project board.
- `demo-meta` gets a `mishka.yml` that passes `mishka validate`, names the user under `release.owners` and as approver, and carries the `mishka-releases` topic. Each service gets a `.mishka.yml`.
- It seeds the release scenario of the MVP spec through real merged pull requests: a migration in demo-api, a new `.env.example` key in demo-web, and a hotfix on demo-worker `main` that is not on `develop`.
- Reruns write nothing when the sandbox is intact. `--reset` rewinds every branch to the seeded history, deletes `rel/*` tags and stray branches, closes open issues and pull requests, and seeds the scenario again. `--dry-run` lists every write and makes none.
- It only changes repositories carrying the `mishka-sandbox` topic, and stops before any write when a repo with a sandbox name exists without it, or when a classic token lacks a scope it needs.
- It ends by printing the link to install a Mishka App on the org and the next walkthrough steps.
- Add `docs/sandbox.md`, a guided walkthrough from an empty org to a closed release: init, doctor, open 0.1.0, refresh, sync, promote prod, close.

## Capabilities

### New Capabilities

- `sandbox`: standing up, rerunning and resetting the poly-repo demo sandbox, and its walkthrough.

### Modified Capabilities

None.

## Out of scope

- Creating the organization: github.com has no API for it. The user creates an empty org by hand once.
- Installing the App: GitHub needs a click. The command prints the link.
- Deleting repositories, issues or the org. Reset rewinds and closes instead, so it never needs the `delete_repo` scope.
- Running the end-to-end suites (#50, #61, #65) and recording the README demo (#63). They build on this command.
- Choosing other repository names or stacks: the sandbox has one fixed shape.

## Impact

- New `packages/core/src/sandbox/`: the blueprint of the sandbox and a reconciler that plans and applies the writes. New GitHub adapter functions for repos, rulesets, environments, Actions settings, git data, refs, pull requests and Projects.
- New `packages/cli/src/commands/sandbox.ts`, registered as `sandbox init`.
- New `docs/sandbox.md`, linked from the README.
- Changesets for `@mishka/core` and `@mishka/cli`.
- Supersedes #13 and #24.
