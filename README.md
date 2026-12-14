<p align="center">
  <img src="./docs/assets/logo.png" alt="Mishka the bear" width="240">
</p>

# Mishka

*Making polyrepo releases bearable.*

Mishka is a GitHub-native release orchestrator for teams that ship several repositories together in batches. It coordinates the pipelines, PR templates and conventions each repository already has, and records every decision and piece of evidence in one place: a release issue with a living checklist and an append-only audit log.

Mishka never deploys anything itself. It keeps track of what is shipping, in what order, who signed off, and what proof exists.

To host the GitHub App service, see [Running the Mishka App service](docs/app.md).

> **Status:** early development. The v0.1 MVP (core library, CLI and a self-hosted GitHub App) is being built in the open. Builds are published on the channels below once the first release is cut.

## Release channels

| Channel | Branch | Install | What it contains |
|---|---|---|---|
| Stable | `main` | `npm i -g @mishka-release/cli` | Changes that have been reviewed and validated by the community. |
| Experimental | `develop` | `npm i -g @mishka-release/cli@next` | Changes that have passed code review but have not yet had full testing. Expect rough edges. |

Both install the `mishka` command. The App image follows the same channels: `ghcr.io/mishka-release-management/mishka-app:latest` and `:next`. How releases are cut is in [docs/release.md](docs/release.md).

## How Mishka is built

Every change starts from a GitHub issue and follows spec-driven development with [OpenSpec](https://openspec.dev): a short proposal and a spec are agreed on before any code is written. The full workflow, including how issues move across the project board, is in [docs/contributing/workflow.md](docs/contributing/workflow.md).

## Contributing

Suggestions and code contributions are very welcome. Mishka is maintained by one person for now, so a few guidelines keep reviews fast and the project healthy:

1. **Start from an issue, then a spec.** Each pull request should link an issue and include an OpenSpec proposal and spec that describe the change. It is a little ceremony, but it makes review much quicker. Chores, tests and docs-only changes can skip the spec.
2. **Keep pull requests focused.** One feature or fix per pull request. For larger ideas, please open a discussion first so we can shape the change together before you invest the time.
3. **New integrations come later.** Many teams use other version control or issue tracking platforms, and support for them may come once there is broad demand and maintainers to help. Until then, Mishka stays GitHub-only to keep its surface small.
4. **Core formats change carefully.** Changes to the release record, configuration or audit event formats can break existing users. They need either broad agreement from the community or thorough regression and backwards-compatibility tests.

## License

Mishka is licensed under the [Apache License 2.0](LICENSE).
