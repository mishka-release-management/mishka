# Design

## Context

#15's loader returns `ResolvedConfig`: environments, `deploy_order` (a list where a nested list is a parallel group), and per repo `repo` (owner/name) and an optional merged `deploy: { workflow, inputs? }`, where `{environment}` in an input value is filled in at deploy time. #25's `Manifest` has `repos[name].status`, `changed` or `unchanged`. #28's Deploy template renders `DeployView` with one `deploy:<environment>` section each, and already shows "No changes, skipped" for `skipped` repos.

## Goals / Non-Goals

**Goals:**

- A pure function from config and manifest to the view, so `open`, `refresh` and the App render the same checklist.

**Non-Goals:**

- Deploy tracking, checkbox state (see proposal).

## Decisions

### Builder, in `packages/core/src/render/deploy-checklist.ts`

`buildDeployView(config: ResolvedConfig, manifest: Manifest): DeployView`

- One environment entry per `config.environments`, in order.
- One step per `deploy_order` entry, numbered from 1. A string is a one-repo step; a list is a parallel step.
- Per repo: `skipped` when the manifest says `unchanged`. A repo missing from the manifest is treated as changed, which is safe: it shows a checkbox.
- `workflowUrl`: `https://github.com/<owner>/<name>/actions/workflows/<workflow>` (GitHub's page for one workflow, where "Run workflow" lives). Undefined without a `deploy` block.
- `workflow`: the workflow file name, and `inputs`: the input pairs with `{environment}` replaced by the environment's name, in config order.

### View and template change

`DeployView`'s repo entry gains `workflow?: string` and `inputs?: { name: string; value: string }[]`. The template renders:

```markdown
- [ ] [api](https://github.com/acme/api/actions/workflows/deploy.yml): run `deploy.yml` with `environment: uat`
- [ ] [billing](https://github.com/acme/billing/actions/workflows/deploy.yml): run `deploy.yml` with `environment: uat`, `service: billing`
- [ ] web: no deploy workflow configured
- worker: No changes, skipped
```

A repo with a workflow but no inputs renders `run \`deploy.yml\``. Several inputs are separated by commas, each in its own code span. The deploy snapshot from #28 is regenerated, and its fixture gains a workflow and inputs.

### Code spans

The workflow name and each `name: value` pair are a `CodeSpan` in `render.ts`, which #28's markdown escape passes through unchanged. GitHub decodes no entity inside a code span, so an escaped `@acme/web` would show, and be copied, as entities. A code span cannot mention anyone or open an HTML tag. So that a value cannot leave its span, the fence is one backtick longer than the longest backtick run in the text, with a space on each side when the text starts or ends with a backtick. Line breaks are replaced with spaces, so a value can never form a marker line. Every other value goes through the escape as before.

## Risks / Trade-offs

- [GitHub can't prefill workflow inputs from a URL] → The inputs are printed next to the link, so the person running it can copy them. `sync` (#43) checks what actually ran.
