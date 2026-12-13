# Design

## Context

The MVP spec picks Mustache ("Logic-less, safe to let users override later") and puts templates under `render/`. #27 gives `writeSection(body, id, content, { order })`, section IDs matching `^[A-Za-z0-9._-]+(:[A-Za-z0-9._-]+)*$`, and refuses content that holds a marker line. #37 will create a parent issue and three sub-issues: Prechecks, Deploy and Testing.

## Goals / Non-Goals

**Goals:**

- One render path for every command and both modes.
- Each issue is a frame plus named sections, so a later render rewrites one section and leaves human text alone.
- Snapshots a reviewer can read as markdown.

**Non-Goals:**

- Building view data, checkbox state, overrides, creating issues (see proposal).

## Decisions

### Templates are strings in TypeScript modules

`packages/core/src/render/templates/{release,prechecks,deploy,testing}.ts` each export a frame template and its section templates as strings. Strings bundle with tsup with no file lookup at runtime. A later override feature can load the same shapes from files.

### Frame and sections

Each issue kind has:

- a **frame**: text written once when the issue is created, such as a heading and a one-line explanation. People may edit it; Mishka never rewrites it.
- **sections**: Mishka-owned content, each with an ID, rendered from a section template.

| Kind | Sections, in order |
| --- | --- |
| `release` | `release:summary` (version, environments, links to the sub-issues), `release:repos` (repo, short SHA, changed or unchanged, compare link) |
| `prechecks` | `precheck:<repo>` for each repo, in `mishka.yml` order |
| `deploy` | `deploy:<environment>` for each environment |
| `testing` | `testing:<repo>` for each repo |

The manifest block (#25) is not a section; #37 writes it into the release body with `writeManifest`.

### API, in `packages/core/src/render/render.ts`

- `renderSections(kind, view): { id: string; content: string }[]`: each section's content, in order.
- `renderIssueBody(kind, view): string`: the frame, then each section written in with `writeSection`, so the markers come from #27's writer and nothing else.
- `sectionOrder(kind, view): string[]`: the IDs in order, for `writeSection`'s `order` when a later render adds a section.

### View models

Typed in `render.ts`, so builders produce data:

- `ReleaseView`: `version`, `releaseId`, `environments: string[]`, `subIssues: { prechecks, deploy, testing }` (issue numbers, optional before they exist), `repos: { name, fullName, sha, status: "changed" | "unchanged", compareUrl? }[]`.
- `PrechecksView`: `repos: { name, items: { label, status: "pass" | "fail" | "warn" | "manual", summary }[] }[]`. A `manual` item renders as an unticked checkbox, like #33's checklist line.
- `DeployView`: `environments: { name, steps: { number, repos: { name, workflowUrl?, skipped: boolean }[] }[] }[]`. A skipped repo renders "No changes, skipped" with no checkbox (#36's scenario).
- `TestingView`: `repos: { name, note?, prs: { number, title, author, url }[] }[]`.

The renderer fills in derived values itself (short SHAs, "step 2 (parallel)" labels), so templates stay free of logic.

### Escaping

Values are escaped for markdown, not HTML. `render.ts` passes Mustache its own `escape` in the render config, leaving the global `Mustache.escape` alone:

- `&`, `<` and `>` become `&amp;`, `&lt;` and `&gt;`, so a PR title or summary can never form a section marker or an HTML comment.
- `|` becomes `&#124;`, so a name cannot break the repository table.
- `@` becomes `@&#8205;` (a zero-width joiner), so a value such as a PR title cannot mention a person or team. A value that is only a URL keeps its `@`, because the joiner would change where the link points.

Everything else, including `/`, `=`, quotes and backticks, is left as it is, so URLs and the rest of the text read normally. `#12` references still link. Inside a code span GitHub shows an entity literally, so a value with `<` or `@` between backticks reads with the entity. Templates never use triple braces.

### "Templates cannot run code"

Stock Mustache calls a function that a name resolves to, inherited ones such as `constructor` and `toString` included. `render.ts` therefore renders with `DataContext`, a `Mustache.Context` subclass that:

- reads only a value's own properties, walking up the context stack when the first name is not one;
- never calls a function, which renders as nothing;
- keeps each string value on one line, so a value cannot start a new line in the issue.

The scenario test renders a template containing `${1+1}`, `<%= 1+1 %>` and `{{constructor.constructor}}`, and checks that the first two appear literally, that nothing evaluates to `2`, and that the lookup renders empty. It also checks that no function in the data or inherited by it is called.

### Snapshots

`toMatchFileSnapshot` writes `packages/core/test/render/__snapshots__/{release,prechecks,deploy,testing}.md`. Reviewers read them as markdown in the PR diff. The fixture is three repos (api, web, worker): worker unchanged, one manual precheck, a parallel deploy group, and one repo with no PRs and a note.

## Risks / Trade-offs

- [Repo and environment names are free text in `mishka.yml`, but section IDs aren't] → A name such as "my api" makes `writeSection` throw. Restricting names in the config schema is a follow-up for the config capability; this change lets the error surface with the bad ID named.
- [Snapshots churn when wording changes] → That's their job: wording changes show up as readable markdown diffs.
