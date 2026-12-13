# Mishka: agent instructions

Mishka is GitHub-native release orchestration for teams that ship several repositories together. These are the base instructions for every agent working in this repository.

## Before you start

- Every piece of work starts from a GitHub issue. Read the issue and its acceptance criteria first. If the expectations are unclear or incomplete, ask the maintainer before planning. If there is no issue, ask for one, or plan it with the maintainer first: what is changing, why, and how it fits Mishka's patterns and the contributing guidelines in the README.
- Read `docs/design/mvp-spec.md` for the design context of the MVP.
- Only pick up issues in the **Ready** column of the project board.

## Workflow

The full workflow, with the board columns and the OpenSpec step each one maps to, is in `docs/contributing/workflow.md`. Follow it exactly. In short:

1. **Plan first.** One issue is one OpenSpec change, named after the issue. Use `/openspec-propose` to write the proposal, spec delta, design and tasks. Put the issue number in `proposal.md`, and copy the issue's requirements and scenarios into the spec delta under the capability the issue names.
2. **Commit the plan and stop.** Create a `feature/`, `fix/` or `chore/` branch from `develop` named `<type>/<issue-number>-<change-name>`, commit only the change artifacts, open a draft pull request and move the issue to **Review Requested**. Do not write source code until the maintainer comments `plan approved`.
3. **Build.** Use `/openspec-apply-change`. Every scenario becomes at least one test whose name contains the scenario title.
4. **Review.** The orchestrator reviews the code, then the maintainer does the final review. Requested changes come back through **Changes Requested**.
5. **Archive.** After merge, run `/openspec-archive-change`.

Issues labeled `type/chore`, `type/test` or `area/docs` skip OpenSpec and are implemented directly.

The `work-issue` skill walks through these steps for one issue.

## Repository layout

`packages/`, `docs/` and `openspec/` exist today. `schemas/` and `templates/` arrive with the issues that need them.

```text
packages/
  core/   # all release logic; no CLI or HTTP code here
  cli/    # thin commander layer over core
  app/    # webhook server and handlers; thin layer over core
docs/     # design docs, contributing guides and the docs site
schemas/  # generated JSON Schemas; never edit by hand
templates/
openspec/ # live specs (specs/) and in-flight changes (changes/)
```

## Commands

`schemas` and `secrets:scan` arrive with their own issues; the rest work today.

```bash
pnpm install
pnpm build
pnpm test          # unit tests, no network
pnpm lint
pnpm typecheck
pnpm schemas       # regenerate JSON Schemas from zod
pnpm secrets:scan  # gitleaks with the CI config
openspec validate --all
```

## Rules that are never broken

1. Mishka never edits issue content outside its own `<!-- mishka:begin ... -->` / `<!-- mishka:end ... -->` markers.
2. Audit event comments are append-only. Corrections are new events, never edits.
3. Every command and handler is idempotent: running it twice writes nothing the second time.
4. Release logic lives only in `packages/core`. The CLI and the App call it; they never reimplement it.
5. No local state files. All state lives in GitHub.
6. Agents and the CLI act as the user; only the App acts as `mishka[bot]`.
7. Recorded API fixtures use obviously fake tokens such as `ghs_REDACTED`.
8. Pin every GitHub Action to a full commit SHA with a version comment.

## Design principles

- **Abstraction over addition.** If you find yourself making the same kind of change in several layers, centralize it behind one interface instead of scattering it. Watch for repeated conditional checks, post-processing steps that pile up, and patterns that grow fragile and hard to follow over time.
- **Keep the surface small.** Mishka is GitHub-only. Do not add integrations or providers unless an issue asks for them.
- **Treat core formats as contracts.** The config, hook and audit event formats are relied on by users. Changes to them need regression and backwards-compatibility tests.

## Testing

- Unit tests use recorded GitHub API and webhook fixtures under `test/fixtures`; no network.
- End-to-end tests run against the `mishka-demo` org and reset it first with the demo reset script.
- Property tests are required for section markers and checkbox-state merging.
