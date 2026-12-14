# Tasks

## 1. Config

- [ ] 1.1 Change `CentralConfigV1` and `RepoConfigV1` as design.md describes, regenerate the schemas, and resolve prechecks in the loader; verify with tests named "Central precheck", "Command in a service repo is rejected" and "Unknown precheck ID", plus an unknown name in `repos` and duplicate IDs

## 2. Prechecks

- [ ] 2.1 Run the resolved central prechecks from the meta repo checkout; verify with tests named "Precheck listed centrally", "Service repo opts in" and "Service repo cannot change the command"

## 3. CLI

- [ ] 3.1 Add commands to the `open --dry-run` plan; verify with a test named "Dry run shows commands"
- [ ] 3.2 Make `hook test` read only `mishka.yml` and look up prechecks by ID; verify with a test named "Hook test in a service repo" and update the existing hook-test tests
- [ ] 3.3 Update `init`'s templates and fixtures

## 4. Wrap-up

- [ ] 4.1 Add changesets for core and cli, and run `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm schemas` (no diff) and `openspec validate central-hook-commands --strict`; verify all pass

## Workflow follow-up

- Archive after merge. Update the demo meta repo's config when demo work resumes.
